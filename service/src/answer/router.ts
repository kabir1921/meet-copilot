import type Database from "better-sqlite3";
import { evaluateArithmetic, extractArithmeticExpression } from "./arithmetic.js";
import { detectConflict, searchDocuments } from "../retrieval/search.js";
import type { AnswerCard, SourceLabel } from "./types.js";
import { streamGemini, type GeminiRequest } from "./geminiClient.js";

export interface RoutingContext {
  db: Database.Database;
  clientId: string | null;
  /** Opt-in per-meeting toggle, only meaningful if consentGemini is also true. */
  geminiLiveAssistEnabled: boolean;
  consentGemini: boolean;
  /** Hard override: when true, Gemini is never used for this session regardless of the toggle above. */
  strictMode: boolean;
  geminiApiKey: string | null;
  contextLines: string[];
}

function documentCard(question: string, hits: ReturnType<typeof searchDocuments>, nowMs: number): AnswerCard {
  const { conflicting, currentHits, historicalHits } = detectConflict(hits);
  const top = currentHits[0] ?? hits[0];
  const bullets: string[] = [];
  const sources: SourceLabel[] = [];

  const ordered = [...currentHits, ...historicalHits].slice(0, 3);
  for (const hit of ordered) {
    const label = hit.status === "historical" ? " (historical)" : "";
    bullets.push(`${hit.content.slice(0, 220)}${hit.content.length > 220 ? "..." : ""}${label}`);
    sources.push({ kind: "local-document", filename: hit.filename, section: hit.section, status: hit.status });
  }

  return {
    questionText: question,
    category: "document",
    oneLiner: top.content.split(/(?<=[.!?])\s/)[0]?.slice(0, 200) ?? top.content.slice(0, 200),
    bullets,
    sources,
    uncertain: conflicting,
    uncertaintyNote: conflicting
      ? "Current and historical documents disagree on a figure here - shown separately, newest/current material listed first."
      : undefined,
    createdAtMs: nowMs,
  };
}

export function routeLocalOnly(question: string, ctx: RoutingContext, nowMs: number): AnswerCard | null {
  const expr = extractArithmeticExpression(question);
  if (expr) {
    try {
      const result = evaluateArithmetic(expr);
      return {
        questionText: question,
        category: "arithmetic",
        oneLiner: `${expr} = ${result}`,
        bullets: [],
        sources: [{ kind: "deterministic" }],
        uncertain: false,
        createdAtMs: nowMs,
      };
    } catch {
      // Falls through to document/Gemini routing if the expression doesn't parse.
    }
  }

  const hits = searchDocuments(ctx.db, question, ctx.clientId);
  if (hits.length > 0) {
    return documentCard(question, hits, nowMs);
  }

  return null;
}

export function canUseGemini(ctx: RoutingContext): boolean {
  return !ctx.strictMode && ctx.geminiLiveAssistEnabled && ctx.consentGemini && !!ctx.geminiApiKey;
}

/**
 * Full routing: tries deterministic/local answers first. Only falls through
 * to Gemini when strictMode is off, Live Assist is on, consent was given,
 * and a key is configured. If a local document hit exists but is not marked
 * safe_to_share, it is shown as a LOCAL card and never forwarded to Gemini.
 */
export async function* routeQuestion(question: string, ctx: RoutingContext, nowMs: number): AsyncGenerator<AnswerCard> {
  const local = routeLocalOnly(question, ctx, nowMs);
  if (local) {
    yield local;
    return;
  }

  if (!canUseGemini(ctx)) {
    yield {
      questionText: question,
      category: "unavailable",
      oneLiner: "Needs public lookup - no local match, and Gemini Live Assist is off or unavailable for this meeting.",
      bullets: [],
      sources: [],
      uncertain: true,
      createdAtMs: nowMs,
    };
    return;
  }

  const hits = searchDocuments(ctx.db, question, ctx.clientId).filter((h) => h.safeToShare);
  const req: GeminiRequest = {
    question,
    contextLines: ctx.contextLines,
    safeSnippets: hits.map((h) => ({ filename: h.filename, section: h.section, content: h.content })),
  };

  let acc = "";
  for await (const chunk of streamGemini(ctx.geminiApiKey as string, req)) {
    acc += chunk;
    yield {
      questionText: question,
      category: "gemini",
      oneLiner: acc.split(/(?<=[.!?])\s/)[0]?.slice(0, 200) ?? acc.slice(0, 200),
      bullets: [],
      sources: [{ kind: "gemini", note: "external general knowledge - not verified against local documents" }],
      uncertain: false,
      createdAtMs: nowMs,
    };
  }
}
