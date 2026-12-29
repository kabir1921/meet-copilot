import type { QuestionCandidate } from "./types.js";
import type { AnswerCard } from "../answer/types.js";

export interface SuggestionManagerOptions {
  /** How long to wait after question-end before showing the card, if the user hasn't started replying. */
  showDelayMs: number;
  /** Quiet period after a suggestion is shown or dismissed, before another automatic suggestion can appear. */
  cooldownMs: number;
}

export const DEFAULT_SUGGESTION_OPTIONS: SuggestionManagerOptions = {
  showDelayMs: 1200,
  cooldownMs: 3000,
};

type State =
  | { phase: "idle" }
  | { phase: "pending"; question: QuestionCandidate; detectedAtMs: number; precomputed: AnswerCard | null }
  | { phase: "cooldown"; until: number };

/**
 * Pure decision logic for opt-in automatic suggestions. All time is passed in
 * explicitly (no internal timers) so behavior is deterministic in tests; the
 * server wraps this with a real clock.
 *
 * Precompute (local retrieval, and the immediate Gemini send when that mode
 * is on) starts the instant a question is detected - it is NOT gated by
 * showDelayMs. showDelayMs only gates when the card becomes visible, and only
 * if the user hasn't started answering.
 */
export class SuggestionManager {
  private state: State = { phase: "idle" };

  constructor(private readonly opts: SuggestionManagerOptions = DEFAULT_SUGGESTION_OPTIONS) {}

  get currentState(): Readonly<State> {
    return this.state;
  }

  /** Call when questionDetect fires. Returns true if the caller should start precomputing an answer now. */
  onQuestionDetected(question: QuestionCandidate, nowMs: number): boolean {
    if (this.state.phase === "cooldown" && nowMs < this.state.until) {
      return false;
    }
    this.state = { phase: "pending", question, detectedAtMs: nowMs, precomputed: null };
    return true;
  }

  /** Call when the precomputed answer (local or Gemini) finishes. Ignored if the question went stale in the meantime. */
  onPrecomputed(card: AnswerCard, forQuestionText: string): void {
    if (this.state.phase === "pending" && this.state.question.text === forQuestionText) {
      this.state.precomputed = card;
    }
  }

  /** Call whenever a new "me" segment starts - cancels the pending suggestion so it won't appear while the user is replying. */
  onMeStartedSpeaking(nowMs: number): void {
    if (this.state.phase === "pending") {
      this.state = { phase: "cooldown", until: nowMs + this.opts.cooldownMs };
    }
  }

  /** Poll on a short interval (e.g. every 200ms). Returns the card the moment it should become visible, else null. */
  checkShow(nowMs: number): AnswerCard | null {
    if (this.state.phase !== "pending" || !this.state.precomputed) return null;
    if (nowMs - this.state.detectedAtMs < this.opts.showDelayMs) return null;
    const card = this.state.precomputed;
    this.state = { phase: "cooldown", until: nowMs + this.opts.cooldownMs };
    return card;
  }

  /** User dismissed the card, or clicked "answer last question" manually (bypassing the auto flow). */
  dismiss(nowMs: number): void {
    this.state = { phase: "cooldown", until: nowMs + this.opts.cooldownMs };
  }

  reset(): void {
    this.state = { phase: "idle" };
  }
}
