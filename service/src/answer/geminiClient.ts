export interface GeminiRequest {
  /** The detected question text only. */
  question: string;
  /** A few of the most recent transcript lines needed to disambiguate the question - never the full transcript. */
  contextLines: string[];
  /** Local document snippets the user has explicitly marked safe to send. Never raw client files wholesale. */
  safeSnippets: { filename: string; section: string; content: string }[];
}

export interface GeminiOutboundPayload {
  endpoint: string;
  model: string;
  promptSentToGoogle: string;
}

const DEFAULT_MODEL = "gemini-2.0-flash";

/** Builds exactly what will be sent to Google - used both to make the real call and to assert, in tests, what left the machine. */
export function buildGeminiPrompt(req: GeminiRequest): string {
  const parts: string[] = [];
  parts.push(
    "You are assisting someone live on a call. Answer the question briefly and factually. " +
      "Give a one-sentence answer first, then up to three short supporting bullets. " +
      "If you are not confident, say so plainly instead of guessing."
  );
  if (req.contextLines.length > 0) {
    parts.push("Recent conversation context (for disambiguation only):");
    parts.push(req.contextLines.slice(-5).join("\n"));
  }
  if (req.safeSnippets.length > 0) {
    parts.push("Reference material explicitly approved to share:");
    for (const s of req.safeSnippets) {
      parts.push(`[${s.filename} - ${s.section}]: ${s.content}`);
    }
  }
  parts.push(`Question: ${req.question}`);
  return parts.join("\n\n");
}

export function describeOutboundPayload(req: GeminiRequest, model = DEFAULT_MODEL): GeminiOutboundPayload {
  return {
    endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent`,
    model,
    promptSentToGoogle: buildGeminiPrompt(req),
  };
}

export class GeminiError extends Error {}

/**
 * Streams text chunks from Gemini. The ONLY data sent is the prompt built by
 * buildGeminiPrompt above (question + last few context lines + explicitly
 * safe-marked snippets) - never the full transcript, notes, or raw files.
 * Callers must only invoke this after the per-meeting Gemini Live Assist
 * toggle is on and consent has been confirmed.
 */
export async function* streamGemini(apiKey: string, req: GeminiRequest, model = DEFAULT_MODEL, fetchImpl: typeof fetch = fetch): AsyncGenerator<string> {
  const prompt = buildGeminiPrompt(req);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] }),
  });

  if (!res.ok || !res.body) {
    throw new GeminiError(`Gemini request failed: ${res.status} ${res.statusText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;
      try {
        const parsed = JSON.parse(jsonStr);
        const text = parsed?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
        if (text) yield text;
      } catch {
        // Ignore malformed partial SSE frames; the next chunk may complete it.
      }
    }
  }
}
