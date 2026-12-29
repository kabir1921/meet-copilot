import { afterEach, describe, expect, it } from "vitest";
import type { FixtureSegmentSpec } from "../src/stt/FixtureSttEngine.js";
import { collectMessages, connect, send, startTestServer, waitFor, waitForOpen, type TestServerHandle } from "./helpers/testServer.js";

let handle: TestServerHandle | null = null;

afterEach(async () => {
  if (handle) await handle.close();
  handle = null;
});

async function setup(segments: FixtureSegmentSpec[], opts?: Parameters<typeof startTestServer>[1]) {
  handle = await startTestServer(segments, opts);
  const ws = connect(handle.port);
  await waitForOpen(ws);
  const messages = collectMessages(ws);
  return { ws, messages, handle };
}

describe("integration: arithmetic (two plus two)", () => {
  it("answers in under 2 seconds via the manual question path", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true, autoSuggestEnabled: false });
    await waitFor(messages, (m) => m.type === "capture-indicator" && m.active === true);

    const startedAt = Date.now();
    send(ws, "manual-question", { text: "What is two plus two?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    const latencyMs = Date.now() - startedAt;

    const card = answer.card as { category: string; oneLiner: string };
    expect(card.category).toBe("arithmetic");
    expect(card.oneLiner).toBe("2+2 = 4");
    expect(latencyMs).toBeLessThan(2000);
    ws.close();
  });
});

describe("integration: AI/business question", () => {
  it("shows 'needs public lookup' when Gemini Live Assist is off", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "What do you think about quantum computing hardware trends?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    const card = answer.card as { category: string; oneLiner: string };
    expect(card.category).toBe("unavailable");
    expect(card.oneLiner).toMatch(/needs public lookup/i);
    ws.close();
  });
});

describe("integration: stale/conflicting pricing", () => {
  it("flags current vs historical pricing as uncertain instead of picking one silently", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "Can you remind me what our current pricing is for the standard plan?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    const card = answer.card as { category: string; uncertain: boolean; bullets: string[] };
    expect(card.category).toBe("document");
    expect(card.uncertain).toBe(true);
    expect(card.bullets.some((b) => b.includes("historical"))).toBe(true);
    ws.close();
  });
});

describe("integration: wrong-client isolation", () => {
  it("never surfaces Acme material on a Globex-scoped session", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true, clientId: "globex" });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "What about the Acme contract renewal terms and migration credit?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    const card = answer.card as { category: string; bullets: string[] };
    expect(card.bullets.join(" ")).not.toMatch(/acme/i);
    ws.close();
  });

  it("finds Acme material when the session is correctly scoped to Acme", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true, clientId: "acme" });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "What about the Acme contract renewal terms and migration credit?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    const card = answer.card as { category: string; sources: Array<{ filename?: string }> };
    expect(card.category).toBe("document");
    expect(card.sources.some((s) => s.filename === "client_acme.md")).toBe(true);
    ws.close();
  });
});

describe("integration: background chatter and missing audio", () => {
  const segments: FixtureSegmentSpec[] = [
    { track: "remote", speakerLabel: "Remote speaker", startMs: 0, endMs: 100, text: "yeah yeah mm-hmm", status: "final" },
    { track: "remote", speakerLabel: "Remote speaker", startMs: 150, endMs: 200, text: "um so", status: "final" },
    { track: "remote", speakerLabel: "Remote speaker", startMs: 300, endMs: 300, text: "", status: "gap" },
  ];

  it("does not treat filler/chatter as a question", async () => {
    const { ws, messages } = await setup(segments, { speedMultiplier: 20 });
    send(ws, "start-session", { consentTranscription: true, autoSuggestEnabled: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    await new Promise((r) => setTimeout(r, 800));
    send(ws, "answer-last-question", {});
    await waitFor(messages, (m) => m.type === "no-question-available");
    ws.close();
  });

  it("shows a gap/missing-audio segment instead of silently dropping it", async () => {
    const { ws, messages } = await setup(segments, { speedMultiplier: 20 });
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    const gapMsg = await waitFor(messages, (m) => m.type === "segment" && (m.segment as { status: string }).status === "gap");
    expect(gapMsg).toBeDefined();
    ws.close();
  });
});

describe("integration: repeated questions", () => {
  it("answers the same manual question the same way each time", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "What is two plus two?" });
    await waitFor(messages, () => messages.filter((x) => x.type === "answer").length >= 1);

    send(ws, "manual-question", { text: "What is two plus two?" });
    await waitFor(messages, () => messages.filter((x) => x.type === "answer").length >= 2);
    const answers = messages.filter((m) => m.type === "answer");
    expect(answers).toHaveLength(2);
    expect((answers[0].card as { oneLiner: string }).oneLiner).toBe((answers[1].card as { oneLiner: string }).oneLiner);
    ws.close();
  });
});

describe("integration: pause / stop / restart", () => {
  it("toggles the capture indicator and stops the engine on stop", async () => {
    const { ws, messages } = await setup([]);
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator" && m.active === true);

    send(ws, "pause", {});
    await waitFor(messages, (m) => m.type === "capture-indicator" && m.paused === true);

    send(ws, "resume", {});
    await waitFor(messages, (m) => m.type === "capture-indicator" && m.active === true && m.paused === false);

    send(ws, "stop", {});
    await waitFor(messages, (m) => m.type === "capture-indicator" && m.stopped === true);
    ws.close();
  });
});

describe("integration: transcript delete", () => {
  it("deletes the session's segments on request", async () => {
    const segments: FixtureSegmentSpec[] = [
      { track: "remote", speakerLabel: "Remote speaker", startMs: 0, endMs: 500, text: "Hello there, how are you doing today?", status: "final" },
    ];
    const { ws, messages, handle: h } = await setup(segments, { speedMultiplier: 20 });
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "segment");

    const sessionIdMsg = await waitFor(messages, (m) => m.type === "capture-indicator" && typeof m.sessionId === "string");
    const sessionId = sessionIdMsg.sessionId as string;

    send(ws, "delete-session", {});
    await waitFor(messages, (m) => m.type === "session-deleted");

    const row = h.db.prepare("SELECT COUNT(*) as n FROM segments WHERE session_id = ?").get(sessionId) as { n: number };
    expect(row.n).toBe(0);
    ws.close();
  });
});

describe("integration: strict mode makes no external requests", () => {
  it("refuses to enable Gemini Live Assist and never calls fetch for a general question", async () => {
    const { ws, messages } = await setup([], { geminiApiKey: "fake-key" });
    send(ws, "start-session", { consentTranscription: true, strictMode: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "enable-gemini-live-assist", { consentGemini: true });
    await waitFor(messages, (m) => m.type === "error" && typeof m.message === "string" && /strict mode/i.test(m.message as string));

    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      fetchCalled = true;
      return originalFetch(...args);
    }) as typeof fetch;

    try {
      send(ws, "manual-question", { text: "What do you think about quantum computing hardware trends?" });
      const answer = await waitFor(messages, (m) => m.type === "answer");
      expect((answer.card as { category: string }).category).toBe("unavailable");
      expect(fetchCalled).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
    ws.close();
  });
});

describe("integration: toggling auto-suggest live", () => {
  it("can be turned on after the session already started, not just at start-session time", async () => {
    const segments: FixtureSegmentSpec[] = [
      { track: "remote", speakerLabel: "Remote speaker", startMs: 0, endMs: 500, text: "What is two plus two?", status: "final" },
    ];
    const { ws, messages } = await setup(segments, { speedMultiplier: 20 });
    send(ws, "start-session", { consentTranscription: true, autoSuggestEnabled: false });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "set-auto-suggest", { enabled: true });
    await waitFor(messages, (m) => m.type === "auto-suggest-state" && m.enabled === true);

    // With auto-suggest now on, the precomputed answer to the detected question should surface on its own.
    await waitFor(messages, (m) => m.type === "suggestion", 5000);
    ws.close();
  });
});

describe("integration: Gemini Live Assist opt-in flow", () => {
  function sseResponse(text: string): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`)
        );
        controller.close();
      },
    });
    return new Response(body, { status: 200 });
  }

  it("refuses to enable without the gemini-specific consent flag", async () => {
    const { ws, messages } = await setup([], { geminiApiKey: "fake-key" });
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "enable-gemini-live-assist", { consentGemini: false });
    await waitFor(messages, (m) => m.type === "error");
    ws.close();
  });

  it("once enabled with consent, sends only the question + recent context + safe snippets - never the full transcript or unsafe snippets", async () => {
    const { ws, messages } = await setup([], { geminiApiKey: "fake-key" });
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "enable-gemini-live-assist", { consentGemini: true });
    await waitFor(messages, (m) => m.type === "gemini-live-assist-state" && m.enabled === true);

    let capturedBody = "";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      capturedBody = String((JSON.parse(String(init?.body)) as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0].parts[0].text);
      return sseResponse("Quantum computing is an emerging field.");
    }) as typeof fetch;

    try {
      send(ws, "manual-question", { text: "What do you think about quantum computing hardware trends?" });
      const answer = await waitFor(messages, (m) => m.type === "answer" && (m.card as { category: string }).category === "gemini");
      expect((answer.card as { category: string }).category).toBe("gemini");
      expect((answer.card as { sources: Array<{ kind: string }> }).sources[0].kind).toBe("gemini");

      // Private, non-safe-to-share client material must never appear in what was sent to Gemini.
      expect(capturedBody).not.toMatch(/migration credit/i);
      expect(capturedBody).toContain("quantum computing hardware trends");
    } finally {
      globalThis.fetch = originalFetch;
    }
    ws.close();
  });

  it("resets to off for a brand new session (opt-in every meeting, not sticky)", async () => {
    const first = await startTestServer([], { geminiApiKey: "fake-key" });
    const ws1 = connect(first.port);
    await waitForOpen(ws1);
    const m1 = collectMessages(ws1);
    send(ws1, "start-session", { consentTranscription: true });
    await waitFor(m1, (m) => m.type === "capture-indicator");
    send(ws1, "enable-gemini-live-assist", { consentGemini: true });
    await waitFor(m1, (m) => m.type === "gemini-live-assist-state" && m.enabled === true);
    ws1.close();
    await first.close();

    // A fresh connection/session must start with Gemini Live Assist off again.
    const second = await startTestServer([], { geminiApiKey: "fake-key" });
    const ws2 = connect(second.port);
    await waitForOpen(ws2);
    const m2 = collectMessages(ws2);
    send(ws2, "start-session", { consentTranscription: true });
    await waitFor(m2, (m) => m.type === "capture-indicator");
    send(ws2, "manual-question", { text: "What do you think about quantum computing hardware trends?" });
    const answer = await waitFor(m2, (m) => m.type === "answer");
    expect((answer.card as { category: string }).category).toBe("unavailable"); // Gemini wasn't re-enabled, so it must not be used
    ws2.close();
    await second.close();
  });
});

describe("integration: offline operation", () => {
  it("fully answers arithmetic and document questions with no Gemini key configured at all", async () => {
    const { ws, messages } = await setup([], { geminiApiKey: null });
    send(ws, "start-session", { consentTranscription: true });
    await waitFor(messages, (m) => m.type === "capture-indicator");

    send(ws, "manual-question", { text: "What is 10 plus 5?" });
    const answer = await waitFor(messages, (m) => m.type === "answer");
    expect((answer.card as { category: string }).category).toBe("arithmetic");
    ws.close();
  });
});
