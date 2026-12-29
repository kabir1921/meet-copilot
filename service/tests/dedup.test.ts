import { describe, expect, it } from "vitest";
import { reconcileFinal, draftSupersededBy, normalize } from "../src/transcript/dedup.js";
import type { Segment } from "../src/transcript/types.js";

function seg(partial: Partial<Segment>): Segment {
  return {
    id: "x",
    sessionId: "s1",
    track: "remote",
    speakerLabel: "Remote speaker",
    startMs: 0,
    endMs: 1000,
    text: "hello",
    status: "final",
    ...partial,
  };
}

describe("normalize", () => {
  it("lowercases and strips punctuation", () => {
    expect(normalize("What is TWO plus two?")).toBe("what is two plus two");
  });
});

describe("draftSupersededBy", () => {
  it("is true for overlapping same-track ranges", () => {
    const draft = seg({ id: "d1", status: "draft", startMs: 0, endMs: 2000 });
    const final = seg({ id: "f1", status: "final", startMs: 1000, endMs: 3000 });
    expect(draftSupersededBy(draft, final)).toBe(true);
  });

  it("is false for different tracks", () => {
    const draft = seg({ id: "d1", track: "me", status: "draft", startMs: 0, endMs: 2000 });
    const final = seg({ id: "f1", track: "remote", status: "final", startMs: 1000, endMs: 3000 });
    expect(draftSupersededBy(draft, final)).toBe(false);
  });
});

describe("reconcileFinal", () => {
  it("accepts a non-overlapping final as-is", () => {
    const existing = seg({ id: "a", startMs: 0, endMs: 1000, text: "hi there" });
    const incoming = seg({ id: "b", startMs: 2000, endMs: 3000, text: "second thing" });
    const { committed, dropped, accepted } = reconcileFinal([existing], incoming);
    expect(accepted).toBe(true);
    expect(dropped).toEqual([]);
    expect(committed.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("drops a pure duplicate re-emission and keeps the original", () => {
    const existing = seg({ id: "a", startMs: 3000, endMs: 5200, text: "Quick one to start - what is two plus two?" });
    const incoming = seg({ id: "b", startMs: 3100, endMs: 5300, text: "Quick one to start - what is two plus two?" });
    const { committed, dropped, accepted } = reconcileFinal([existing], incoming);
    expect(accepted).toBe(false);
    expect(dropped).toEqual([]);
    expect(committed).toEqual([existing]);
  });

  it("supersedes a stale prefix with the extended final", () => {
    const existing = seg({ id: "a", startMs: 0, endMs: 1500, text: "what about" });
    const incoming = seg({ id: "b", startMs: 0, endMs: 2500, text: "what about the Acme contract renewal terms" });
    const { committed, dropped, accepted } = reconcileFinal([existing], incoming);
    expect(accepted).toBe(true);
    expect(dropped).toEqual(["a"]);
    expect(committed.map((s) => s.id)).toEqual(["b"]);
  });

  it("ignores an incoming final that is a strict subset of what we already have", () => {
    const existing = seg({ id: "a", startMs: 0, endMs: 2500, text: "what about the Acme contract renewal terms" });
    const incoming = seg({ id: "b", startMs: 0, endMs: 1500, text: "what about" });
    const { committed, accepted } = reconcileFinal([existing], incoming);
    expect(accepted).toBe(false);
    expect(committed).toEqual([existing]);
  });

  it("keeps genuinely distinct overlapping speech rather than guessing", () => {
    const existing = seg({ id: "a", startMs: 0, endMs: 1000, text: "completely different sentence" });
    const incoming = seg({ id: "b", startMs: 500, endMs: 1500, text: "another unrelated remark" });
    const { committed, dropped, accepted } = reconcileFinal([existing], incoming);
    expect(accepted).toBe(true);
    expect(dropped).toEqual([]);
    expect(committed.map((s) => s.id).sort()).toEqual(["a", "b"]);
  });
});
