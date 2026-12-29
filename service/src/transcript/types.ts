export type Track = "me" | "remote";
/** "gap" marks a detected silence/mute/unavailable-audio span - shown in the transcript, never silently dropped. */
export type SegmentStatus = "draft" | "final" | "gap";

export interface Segment {
  id: string;
  sessionId: string;
  track: Track;
  /** "Me" for the local mic track; "Remote speaker" (or "Remote speaker 2", ...) when attribution is unknown. Never an invented name. */
  speakerLabel: string;
  startMs: number;
  endMs: number;
  text: string;
  status: SegmentStatus;
}

export interface QuestionCandidate {
  text: string;
  endMs: number;
  track: Track;
  confidence: "high" | "medium";
}
