import { describe, expect, it } from "vitest";
import { SuggestionManager } from "../src/transcript/suggestionManager.js";
import type { QuestionCandidate } from "../src/transcript/types.js";
import type { AnswerCard } from "../src/answer/types.js";

const Q: QuestionCandidate = { text: "What is two plus two?", endMs: 5000, track: "remote", confidence: "high" };

function card(text = "What is two plus two?"): AnswerCard {
  return { questionText: text, category: "arithmetic", oneLiner: "2+2 = 4", bullets: [], sources: [], uncertain: false, createdAtMs: 0 };
}

describe("SuggestionManager", () => {
  it("starts precompute immediately on detection", () => {
    const sm = new SuggestionManager({ showDelayMs: 1200, cooldownMs: 3000 });
    const started = sm.onQuestionDetected(Q, 0);
    expect(started).toBe(true);
  });

  it("does not show the card before showDelayMs has elapsed", () => {
    const sm = new SuggestionManager({ showDelayMs: 1200, cooldownMs: 3000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card(), Q.text);
    expect(sm.checkShow(500)).toBeNull();
  });

  it("shows the card once showDelayMs has elapsed and it's precomputed", () => {
    const sm = new SuggestionManager({ showDelayMs: 1200, cooldownMs: 3000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card(), Q.text);
    expect(sm.checkShow(1300)).toEqual(card());
  });

  it("never shows if nothing was precomputed yet", () => {
    const sm = new SuggestionManager({ showDelayMs: 1200, cooldownMs: 3000 });
    sm.onQuestionDetected(Q, 0);
    expect(sm.checkShow(5000)).toBeNull();
  });

  it("cancels the pending suggestion when the user starts speaking", () => {
    const sm = new SuggestionManager({ showDelayMs: 1200, cooldownMs: 3000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card(), Q.text);
    sm.onMeStartedSpeaking(400); // user starts replying before the delay elapses
    expect(sm.checkShow(1300)).toBeNull();
  });

  it("enforces a cooldown after a suggestion is shown", () => {
    const sm = new SuggestionManager({ showDelayMs: 100, cooldownMs: 3000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card(), Q.text);
    expect(sm.checkShow(200)).not.toBeNull();

    const secondQuestion: QuestionCandidate = { ...Q, text: "Another question?" };
    const started = sm.onQuestionDetected(secondQuestion, 500); // still within cooldown
    expect(started).toBe(false);
  });

  it("allows a new suggestion once the cooldown has elapsed", () => {
    const sm = new SuggestionManager({ showDelayMs: 100, cooldownMs: 1000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card(), Q.text);
    sm.checkShow(200); // now in cooldown until 200 + 1000 = 1200

    const secondQuestion: QuestionCandidate = { ...Q, text: "Another question?" };
    const started = sm.onQuestionDetected(secondQuestion, 1300);
    expect(started).toBe(true);
  });

  it("ignores a stale precompute result for a different question", () => {
    const sm = new SuggestionManager({ showDelayMs: 100, cooldownMs: 1000 });
    sm.onQuestionDetected(Q, 0);
    sm.onPrecomputed(card("Some other stale question"), "Some other stale question");
    expect(sm.checkShow(200)).toBeNull();
  });
});
