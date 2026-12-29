import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type Database from "better-sqlite3";
import { reconcileFinal, draftSupersededBy } from "./transcript/dedup.js";
import { detectQuestion, DEFAULT_QUESTION_DETECT_OPTIONS } from "./transcript/questionDetect.js";
import { SuggestionManager, DEFAULT_SUGGESTION_OPTIONS } from "./transcript/suggestionManager.js";
import type { Segment } from "./transcript/types.js";
import { Session, persistSessionStart, persistSessionUpdate } from "./session/sessionManager.js";
import { exportSession, deleteSession } from "./session/export.js";
import { routeQuestion, routeLocalOnly, type RoutingContext } from "./answer/router.js";
import type { AnswerCard } from "./answer/types.js";
import type { SttEngine, SttSegmentEvent } from "./stt/SttEngine.js";

export interface ServerDeps {
  db: Database.Database;
  authToken: string;
  geminiApiKey: string | null;
  createSttEngine: () => SttEngine;
}

interface RuntimeState {
  session: Session;
  sttEngine: SttEngine;
  remoteFinals: Segment[];
  meFinals: Segment[];
  draftByTrack: { me: Segment | null; remote: Segment | null };
  suggestions: SuggestionManager;
  lastQuestionText: string | null;
  lastAnswerCard: AnswerCard | null;
  pendingDebounce: ReturnType<typeof setTimeout> | null;
  showInterval: ReturnType<typeof setInterval> | null;
  autoSuggestEnabled: boolean;
  seq: number;
}

function send(ws: WebSocket, type: string, payload: Record<string, unknown> = {}): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

export function createApp(deps: ServerDeps) {
  const { db, authToken, geminiApiKey } = deps;

  const httpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const remoteAddr = req.socket.remoteAddress;
    const isLoopback = remoteAddr === "127.0.0.1" || remoteAddr === "::1" || remoteAddr === "::ffff:127.0.0.1";
    const url = new URL(req.url ?? "/", "http://localhost");
    const token = url.searchParams.get("token");

    if (!isLoopback || token !== authToken) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    let rt: RuntimeState | null = null;

    const cleanup = () => {
      if (rt?.showInterval) clearInterval(rt.showInterval);
      if (rt?.pendingDebounce) clearTimeout(rt.pendingDebounce);
      void rt?.sttEngine.stop();
      rt = null;
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);

    ws.on("message", (raw: Buffer) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        send(ws, "error", { message: "Malformed message" });
        return;
      }

      try {
        handleMessage(ws, msg, () => rt, (next) => (rt = next));
      } catch (err) {
        send(ws, "error", { message: err instanceof Error ? err.message : String(err) });
      }
    });

    function handleMessage(
      socket: WebSocket,
      message: Record<string, unknown>,
      getRt: () => RuntimeState | null,
      setRt: (rt: RuntimeState | null) => void
    ): void {
      const type = message.type as string;

      if (type === "start-session") {
        const clientId = (message.clientId as string | null) ?? null;
        const strictMode = Boolean(message.strictMode);
        const consentTranscription = Boolean(message.consentTranscription);

        const session = new Session(clientId, strictMode);
        if (consentTranscription) session.confirmTranscriptionConsent();
        session.start();
        persistSessionStart(db, session);

        const sttEngine = deps.createSttEngine();
        const newRt: RuntimeState = {
          session,
          sttEngine,
          remoteFinals: [],
          meFinals: [],
          draftByTrack: { me: null, remote: null },
          suggestions: new SuggestionManager(DEFAULT_SUGGESTION_OPTIONS),
          lastQuestionText: null,
          lastAnswerCard: null,
          pendingDebounce: null,
          showInterval: null,
          autoSuggestEnabled: Boolean(message.autoSuggestEnabled),
          seq: 0,
        };
        setRt(newRt);

        sttEngine.onSegment((event) => onSttSegment(socket, newRt, event));
        void sttEngine.start();

        newRt.showInterval = setInterval(() => {
          if (!newRt.autoSuggestEnabled) return;
          const card = newRt.suggestions.checkShow(Date.now());
          if (card) send(socket, "suggestion", { card });
        }, 200);

        send(socket, "capture-indicator", { active: true, sessionId: session.id });
        return;
      }

      const current = getRt();
      if (!current) {
        send(socket, "error", { message: `No active session for message type ${type}` });
        return;
      }

      switch (type) {
        case "audio-chunk": {
          const track = message.track as "me" | "remote";
          const pcm16b64 = message.pcm16 as string | undefined;
          if ((track !== "me" && track !== "remote") || !pcm16b64) return;
          const bytes = Buffer.from(pcm16b64, "base64");
          const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
          current.sttEngine.pushAudio(track, pcm16);
          return;
        }
        case "pause":
          current.session.pause();
          send(socket, "capture-indicator", { active: false, paused: true });
          return;
        case "resume":
          current.session.resume();
          send(socket, "capture-indicator", { active: true, paused: false });
          return;
        case "set-auto-suggest":
          current.autoSuggestEnabled = Boolean(message.enabled);
          send(socket, "auto-suggest-state", { enabled: current.autoSuggestEnabled });
          return;
        case "stop": {
          current.session.stop();
          persistSessionUpdate(db, current.session);
          void current.sttEngine.stop();
          if (current.showInterval) clearInterval(current.showInterval);
          send(socket, "capture-indicator", { active: false, stopped: true });
          return;
        }
        case "enable-gemini-live-assist": {
          if (Boolean(message.consentGemini)) current.session.confirmGeminiConsent();
          current.session.enableGeminiLiveAssist();
          persistSessionUpdate(db, current.session);
          send(socket, "gemini-live-assist-state", { enabled: true });
          return;
        }
        case "disable-gemini-live-assist":
          current.session.disableGeminiLiveAssist();
          persistSessionUpdate(db, current.session);
          send(socket, "gemini-live-assist-state", { enabled: false });
          return;
        case "answer-last-question": {
          if (current.lastAnswerCard) {
            send(socket, "answer", { card: current.lastAnswerCard });
            current.suggestions.dismiss(Date.now());
          } else {
            send(socket, "no-question-available", {});
          }
          return;
        }
        case "manual-question": {
          const text = String(message.text ?? "").trim();
          if (!text) return;
          void runRouting(socket, current, text, true);
          return;
        }
        case "export-session": {
          send(socket, "session-export", { data: exportSession(db, current.session.id) });
          return;
        }
        case "delete-session": {
          deleteSession(db, current.session.id);
          send(socket, "session-deleted", { sessionId: current.session.id });
          return;
        }
        default:
          send(socket, "error", { message: `Unknown message type: ${type}` });
      }
    }

    function onSttSegment(socket: WebSocket, state: RuntimeState, event: SttSegmentEvent): void {
      const segment: Segment = {
        id: `${state.session.id}-${state.seq++}`,
        sessionId: state.session.id,
        track: event.track,
        speakerLabel: event.speakerLabel,
        startMs: event.startMs,
        endMs: event.endMs,
        text: event.text,
        status: event.status,
      };

      if (segment.status === "gap") {
        // Silence/mute/unavailable-audio span: shown as-is, never silently dropped, never fed into dedup or question detection.
        db.prepare(
          "INSERT INTO segments (id, session_id, track, speaker_label, start_ms, end_ms, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).run(segment.id, state.session.id, segment.track, segment.speakerLabel, segment.startMs, segment.endMs, segment.text, segment.status, Date.now());
        send(ws, "segment", { segment });
        return;
      }

      if (segment.status === "draft") {
        const existingDraft = state.draftByTrack[segment.track];
        if (existingDraft && draftSupersededBy(existingDraft, segment)) {
          state.draftByTrack[segment.track] = null;
        }
        state.draftByTrack[segment.track] = segment;
        send(ws, "segment", { segment });
        return;
      }

      // Final: drop the superseded draft for this track, then reconcile against committed finals.
      state.draftByTrack[segment.track] = null;
      const list = segment.track === "remote" ? state.remoteFinals : state.meFinals;
      const { committed, accepted } = reconcileFinal(list, segment);
      if (segment.track === "remote") state.remoteFinals = committed;
      else state.meFinals = committed;

      if (!accepted) return; // pure duplicate of what we already have - nothing new to show or persist

      db.prepare(
        "INSERT INTO segments (id, session_id, track, speaker_label, start_ms, end_ms, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(segment.id, state.session.id, segment.track, segment.speakerLabel, segment.startMs, segment.endMs, segment.text, segment.status, Date.now());

      send(ws, "segment", { segment });

      if (segment.track === "me") {
        state.suggestions.onMeStartedSpeaking(Date.now());
        return;
      }

      // Remote final: debounce question detection until the speaker has paused.
      if (state.pendingDebounce) clearTimeout(state.pendingDebounce);
      state.pendingDebounce = setTimeout(() => {
        const candidate = detectQuestion(state.remoteFinals, DEFAULT_QUESTION_DETECT_OPTIONS.pauseThresholdMs, DEFAULT_QUESTION_DETECT_OPTIONS);
        if (!candidate) return;
        state.lastQuestionText = candidate.text;
        const started = state.suggestions.onQuestionDetected(candidate, Date.now());
        if (started) void precompute(socket, state, candidate.text);
      }, DEFAULT_QUESTION_DETECT_OPTIONS.pauseThresholdMs);
    }

    async function precompute(socket: WebSocket, state: RuntimeState, questionText: string): Promise<void> {
      await runRouting(socket, state, questionText, false);
    }

    async function runRouting(socket: WebSocket, state: RuntimeState, questionText: string, isManual: boolean): Promise<void> {
      const startedAt = Date.now();
      const ctx: RoutingContext = {
        db,
        clientId: state.session.clientId,
        geminiLiveAssistEnabled: state.session.geminiLiveAssistEnabled,
        consentGemini: state.session.consent.gemini,
        strictMode: state.session.strictMode,
        geminiApiKey,
        contextLines: [...state.remoteFinals, ...state.meFinals]
          .sort((a, b) => a.startMs - b.startMs)
          .slice(-5)
          .map((s) => `${s.speakerLabel}: ${s.text}`),
      };

      let firstCard: AnswerCard | null = null;
      for await (const card of routeQuestion(questionText, ctx, Date.now())) {
        const isFirst = firstCard === null;
        firstCard = firstCard ?? card;
        state.lastAnswerCard = card;
        if (isFirst) {
          state.suggestions.onPrecomputed(card, questionText);
        }
        if (isManual) {
          send(socket, "answer", { card });
        } else {
          send(socket, "answer-stream", { card });
        }
      }

      if (firstCard) {
        const latencyMs = Date.now() - startedAt;
        db.prepare(
          "INSERT INTO answer_log (id, session_id, question_text, category, one_liner, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).run(`${state.session.id}-a${state.seq++}`, state.session.id, questionText, firstCard.category, firstCard.oneLiner, latencyMs, Date.now());
      }
    }
  });

  return { httpServer, wss };
}

export function routeFixtureOnly(question: string, ctx: RoutingContext) {
  return routeLocalOnly(question, ctx, Date.now());
}
