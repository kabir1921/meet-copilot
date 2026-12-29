// Offscreen document: the one place in this extension that holds the
// WebSocket connection to the local service and the live audio graph. It
// intentionally outlives the side panel - closing the panel does NOT stop
// capture or transcription; only an explicit Stop, or the tracked tab
// closing/navigating away, does (background.js enforces that).

let ws = null;
let authToken = null;
let audioCtx = null;
let tabStream = null;
let micStream = null;
let paused = false;

const recentSegments = [];
let lastCard = null;
let captureState = { active: false };
let geminiState = { enabled: false };
const MAX_RECENT_SEGMENTS = 300;

function describeError(err) {
  if (!err) return "Unknown error";
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (typeof err?.message === "string") return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function broadcast(message) {
  chrome.runtime.sendMessage({ target: "sidepanel", ...message }).catch(() => {
    // No side panel listening right now - that's fine, capture keeps running.
  });
}

function connectWs() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(`ws://127.0.0.1:8765/?token=${encodeURIComponent(authToken)}`);
    ws.onopen = () => resolve();
    ws.onerror = (e) => reject(e);
    ws.onclose = () => {
      broadcast({ type: "ws-status", connected: false });
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleServiceMessage(msg);
    };
  });
}

function handleServiceMessage(msg) {
  if (msg.type === "segment") {
    recentSegments.push(msg.segment);
    if (recentSegments.length > MAX_RECENT_SEGMENTS) recentSegments.shift();
  } else if (msg.type === "answer" || msg.type === "answer-stream") {
    lastCard = msg.card;
  } else if (msg.type === "capture-indicator") {
    captureState = msg;
  } else if (msg.type === "gemini-live-assist-state") {
    geminiState = msg;
  }
  broadcast(msg);
}

function sendToService(type, payload = {}) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function pcm16ToBase64(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function setupAudioGraph(tabStreamId) {
  audioCtx = new AudioContext({ sampleRate: 48000 });
  await audioCtx.audioWorklet.addModule("pcm-worklet.js");

  // Tab audio: capture the Meet tab's audio AND keep it playing through speakers.
  tabStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: tabStreamId,
      },
    },
  });
  const tabSource = audioCtx.createMediaStreamSource(tabStream);
  tabSource.connect(audioCtx.destination); // keep ordinary Meet audio audible
  const tabWorklet = new AudioWorkletNode(audioCtx, "pcm-extractor");
  tabWorklet.port.onmessage = (ev) => {
    if (paused) return;
    sendToService("audio-chunk", { track: "remote", pcm16: pcm16ToBase64(ev.data) });
  };
  tabSource.connect(tabWorklet);

  // Mic audio: captured separately, NOT connected to destination (would cause echo).
  micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const micSource = audioCtx.createMediaStreamSource(micStream);
  const micWorklet = new AudioWorkletNode(audioCtx, "pcm-extractor");
  micWorklet.port.onmessage = (ev) => {
    if (paused) return;
    sendToService("audio-chunk", { track: "me", pcm16: pcm16ToBase64(ev.data) });
  };
  micSource.connect(micWorklet);
}

function teardownAudioGraph() {
  tabStream?.getTracks().forEach((t) => t.stop());
  micStream?.getTracks().forEach((t) => t.stop());
  tabStream = null;
  micStream = null;
  audioCtx?.close().catch(() => {});
  audioCtx = null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== "offscreen") return undefined;

  (async () => {
    switch (message.type) {
      case "start-capture": {
        authToken = message.authToken;
        try {
          // Always start from a clean slate: if a previous attempt (failed or
          // not) left a WebSocket/session or audio graph running, tear it down
          // first. Otherwise two sessions can end up running at once, each
          // replaying/streaming independently and interleaving in the UI.
          if (ws) {
            sendToService("stop");
            ws.close();
            ws = null;
          }
          teardownAudioGraph();
          recentSegments.length = 0;
          lastCard = null;

          await connectWs();
          // Send start-session BEFORE touching audio capture. Mic acquisition in
          // particular can stall (an offscreen document has no visible surface to
          // show a permission prompt), and the tab-audio worklet can start
          // emitting chunks within ~250ms of being wired up - if start-session
          // were sent after setupAudioGraph, a stalled mic call could let an
          // audio-chunk reach the server before the server knows a session exists.
          sendToService("start-session", {
            clientId: message.clientId ?? null,
            strictMode: !!message.strictMode,
            consentTranscription: !!message.consentTranscription,
            autoSuggestEnabled: !!message.autoSuggestEnabled,
          });
          paused = false;
          await setupAudioGraph(message.tabStreamId);
          sendResponse({ ok: true });
        } catch (err) {
          const description = describeError(err);
          broadcast({ type: "error", message: `Failed to start capture: ${description}` });
          sendResponse({ ok: false, error: description });
        }
        break;
      }
      case "pause":
        paused = true;
        sendToService("pause");
        sendResponse({ ok: true });
        break;
      case "resume":
        paused = false;
        sendToService("resume");
        sendResponse({ ok: true });
        break;
      case "set-auto-suggest":
        sendToService("set-auto-suggest", { enabled: !!message.enabled });
        sendResponse({ ok: true });
        break;
      case "stop":
        sendToService("stop");
        teardownAudioGraph();
        ws?.close();
        ws = null;
        recentSegments.length = 0;
        lastCard = null;
        sendResponse({ ok: true });
        break;
      case "manual-question":
        sendToService("manual-question", { text: message.text });
        sendResponse({ ok: true });
        break;
      case "answer-last-question":
        sendToService("answer-last-question");
        sendResponse({ ok: true });
        break;
      case "enable-gemini-live-assist":
        sendToService("enable-gemini-live-assist", { consentGemini: !!message.consentGemini });
        sendResponse({ ok: true });
        break;
      case "disable-gemini-live-assist":
        sendToService("disable-gemini-live-assist");
        sendResponse({ ok: true });
        break;
      case "export-session":
        sendToService("export-session");
        sendResponse({ ok: true });
        break;
      case "delete-session":
        sendToService("delete-session");
        recentSegments.length = 0;
        lastCard = null;
        sendResponse({ ok: true });
        break;
      case "request-snapshot":
        sendResponse({ ok: true, segments: recentSegments, lastCard, captureState, geminiState });
        break;
      default:
        sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    }
  })();

  return true; // keep the message channel open for the async sendResponse above
});

// If the tab navigates away from Meet or closes, background.js sends "stop" -
// mirrored here defensively in case the offscreen document somehow outlives
// that signal (e.g. a crashed background worker restarting).
window.addEventListener("beforeunload", () => {
  teardownAudioGraph();
  ws?.close();
});
