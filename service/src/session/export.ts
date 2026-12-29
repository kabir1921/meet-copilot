import type Database from "better-sqlite3";
import { deleteSession as deleteSessionRows } from "../db.js";

export interface ExportedSession {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  clientId: string | null;
  segments: Array<{ track: string; speakerLabel: string; startMs: number; endMs: number; text: string; status: string }>;
  answers: Array<{ questionText: string; category: string; oneLiner: string | null; createdAt: number }>;
}

/** Per-meeting export to a plain JSON object the caller can write wherever the user chooses (never auto-uploaded anywhere). */
export function exportSession(db: Database.Database, sessionId: string): ExportedSession {
  const session = db.prepare("SELECT * FROM sessions WHERE id = ?").get(sessionId) as
    | { id: string; started_at: number; ended_at: number | null; client_id: string | null }
    | undefined;
  if (!session) throw new Error(`Unknown session: ${sessionId}`);

  const segments = db
    .prepare("SELECT track, speaker_label as speakerLabel, start_ms as startMs, end_ms as endMs, text, status FROM segments WHERE session_id = ? ORDER BY start_ms")
    .all(sessionId) as ExportedSession["segments"];

  const answers = db
    .prepare("SELECT question_text as questionText, category, one_liner as oneLiner, created_at as createdAt FROM answer_log WHERE session_id = ? ORDER BY created_at")
    .all(sessionId) as ExportedSession["answers"];

  return {
    sessionId: session.id,
    startedAt: session.started_at,
    endedAt: session.ended_at,
    clientId: session.client_id,
    segments,
    answers,
  };
}

/** Permanently deletes this meeting's transcript and answer log. Reference documents are untouched. */
export function deleteSession(db: Database.Database, sessionId: string): void {
  deleteSessionRows(db, sessionId);
}
