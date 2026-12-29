import type { QuestionCandidate, Segment } from "./types.js";

export interface QuestionDetectOptions {
  /** Below this word count, a fragment is treated as a stutter/false start, not a question. */
  minWords: number;
  /** How long the speaker must have stopped talking before we consider the utterance complete. */
  pauseThresholdMs: number;
}

export const DEFAULT_QUESTION_DETECT_OPTIONS: QuestionDetectOptions = {
  minWords: 3,
  pauseThresholdMs: 700,
};

const INTERROGATIVE_START =
  /^(what|why|how|when|where|who|which|whose|whom|can you|could you|do you|does|did|is it|is there|are there|would you|will you|should i|should we|have you|has anyone)\b/i;

/**
 * Looks only at the most recent finalized remote-track utterance. Operates on
 * finalized text only (never drafts) so we never fire on a mid-word partial
 * transcript. Returns null (no question) when the fragment is too short, has
 * no question shape, or the speaker may still be talking.
 */
export function detectQuestion(
  recentRemoteFinals: Segment[],
  sinceLastRemoteFinalMs: number,
  opts: QuestionDetectOptions = DEFAULT_QUESTION_DETECT_OPTIONS
): QuestionCandidate | null {
  if (recentRemoteFinals.length === 0) return null;
  const last = recentRemoteFinals[recentRemoteFinals.length - 1];
  if (last.track !== "remote") return null;

  const text = last.text.trim();
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < opts.minWords) return null;

  const endsWithQuestionMark = /\?\s*$/.test(text);
  const interrogativeStart = INTERROGATIVE_START.test(text);
  if (!endsWithQuestionMark && !interrogativeStart) return null;

  if (sinceLastRemoteFinalMs < opts.pauseThresholdMs) return null;

  return {
    text,
    endMs: last.endMs,
    track: "remote",
    confidence: endsWithQuestionMark ? "high" : "medium",
  };
}
