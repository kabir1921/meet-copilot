import { describe, expect, it } from "vitest";
import { detectQuestion } from "../src/transcript/questionDetect.js";
import type { Segment } from "../src/transcript/types.js";

function finalSeg(text: string, startMs = 0, endMs = 1000): Segment {
  return { id: "x", sessionId: "s", track: "remote", speakerLabel: "Remote speaker", startMs, endMs, text, status: "final" };
}

describe("detectQuestion", () => {
  it("detects a question ending in a question mark after a pause", () => {
    const c = detectQuestion([finalSeg("What is two plus two?")], 1000);
    expect(c).not.toBeNull();
    expect(c?.confidence).toBe("high");
  });

  it("detects an interrogative-start question without a question mark", () => {
    const c = detectQuestion([finalSeg("Can you remind me what the pricing is")], 1000);
    expect(c).not.toBeNull();
    expect(c?.confidence).toBe("medium");
  });

  it("does not fire on a short stutter/filler fragment", () => {
    const c = detectQuestion([finalSeg("um so")], 1000);
    expect(c).toBeNull();
  });

  it("does not fire on background chatter with no question shape", () => {
    const c = detectQuestion([finalSeg("yeah yeah mm-hmm totally agree")], 1000);
    expect(c).toBeNull();
  });

  it("does not fire while the speaker may still be talking (short pause)", () => {
    const c = detectQuestion([finalSeg("What is two plus two?")], 200);
    expect(c).toBeNull();
  });

  it("ignores a non-remote track", () => {
    const seg: Segment = { ...finalSeg("What is two plus two?"), track: "me" };
    const c = detectQuestion([seg], 1000);
    expect(c).toBeNull();
  });

  it("returns null with no finals", () => {
    expect(detectQuestion([], 1000)).toBeNull();
  });
});
