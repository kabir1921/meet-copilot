import type { Segment } from "./types.js";

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function overlapsInTime(a: Pick<Segment, "track" | "startMs" | "endMs">, b: Pick<Segment, "track" | "startMs" | "endMs">): boolean {
  return a.track === b.track && a.startMs < b.endMs && b.startMs < a.endMs;
}

/**
 * A streaming STT engine re-emits a growing "final" as it reprocesses a
 * sliding audio window, so the same utterance can arrive multiple times with
 * slightly different text. This reconciles a newly finalized segment against
 * already-committed finals on the same track: duplicates and stale
 * prefixes/subsets are dropped, genuinely distinct overlapping speech (e.g.
 * cross-talk mis-tracked to the same track) is left alone rather than guessed
 * away.
 */
export function reconcileFinal(
  committed: Segment[],
  incoming: Segment
): { committed: Segment[]; dropped: string[]; accepted: boolean } {
  const overlapping = committed.filter((c) => overlapsInTime(c, incoming));
  const nIncoming = normalize(incoming.text);

  if (nIncoming.length === 0) {
    return { committed, dropped: [], accepted: false };
  }

  for (const existing of overlapping) {
    const nExisting = normalize(existing.text);
    if (nExisting === nIncoming || nExisting.includes(nIncoming)) {
      // incoming adds no new information over what we already have
      return { committed, dropped: [], accepted: false };
    }
  }

  const dropped: string[] = [];
  const remaining = committed.filter((c) => {
    if (!overlapping.includes(c)) return true;
    const nExisting = normalize(c.text);
    if (nIncoming.includes(nExisting)) {
      dropped.push(c.id);
      return false;
    }
    return true;
  });

  const result = [...remaining, incoming].sort((a, b) => a.startMs - b.startMs);
  return { committed: result, dropped, accepted: true };
}

/** A draft is superseded the moment a final covering the same track/time range arrives. */
export function draftSupersededBy(draft: Pick<Segment, "track" | "startMs" | "endMs">, final: Pick<Segment, "track" | "startMs" | "endMs">): boolean {
  return overlapsInTime(draft, final);
}
