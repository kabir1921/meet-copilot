import { describe, expect, it } from "vitest";
import { buildGeminiPrompt, describeOutboundPayload, streamGemini, type GeminiRequest } from "../src/answer/geminiClient.js";

function sseStream(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: chunk }] } }] })}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

describe("buildGeminiPrompt - egress discipline", () => {
  it("includes only the question and the last few context lines, never a full transcript", () => {
    const req: GeminiRequest = {
      question: "What do you think about AI onboarding?",
      contextLines: Array.from({ length: 50 }, (_, i) => `Line ${i}`),
      safeSnippets: [],
    };
    const prompt = buildGeminiPrompt(req);
    expect(prompt).toContain("What do you think about AI onboarding?");
    // Only the last 5 lines should appear - earlier lines must not leak into the outbound payload.
    expect(prompt).toContain("Line 49");
    expect(prompt).toContain("Line 45");
    expect(prompt).not.toContain("Line 44");
    expect(prompt).not.toContain("Line 0");
  });

  it("only includes snippets explicitly passed as safe - callers are responsible for pre-filtering by safe_to_share", () => {
    const req: GeminiRequest = {
      question: "q",
      contextLines: [],
      safeSnippets: [{ filename: "vantagee_about.md", section: "What we do", content: "Data pipelines." }],
    };
    const prompt = buildGeminiPrompt(req);
    expect(prompt).toContain("vantagee_about.md");
    expect(prompt).toContain("Data pipelines.");
  });

  it("describeOutboundPayload exposes exactly what would be sent, for auditing", () => {
    const req: GeminiRequest = { question: "2+2?", contextLines: [], safeSnippets: [] };
    const payload = describeOutboundPayload(req);
    expect(payload.endpoint).toContain("generativelanguage.googleapis.com");
    expect(payload.promptSentToGoogle).toContain("2+2?");
  });
});

describe("streamGemini", () => {
  it("yields incremental text chunks as they arrive", async () => {
    const fakeFetch = (async () => sseStream(["Hello", " world"])) as typeof fetch;
    const req: GeminiRequest = { question: "hi", contextLines: [], safeSnippets: [] };
    const out: string[] = [];
    for await (const chunk of streamGemini("fake-key", req, "gemini-2.0-flash", fakeFetch)) {
      out.push(chunk);
    }
    expect(out).toEqual(["Hello", " world"]);
  });

  it("throws a GeminiError on a non-ok response instead of silently returning nothing", async () => {
    const fakeFetch = (async () => new Response("", { status: 500, statusText: "Server Error" })) as typeof fetch;
    const req: GeminiRequest = { question: "hi", contextLines: [], safeSnippets: [] };
    await expect(async () => {
      for await (const _c of streamGemini("fake-key", req, "gemini-2.0-flash", fakeFetch)) {
        // drain
      }
    }).rejects.toThrow();
  });
});
