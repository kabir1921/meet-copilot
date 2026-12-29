import Database from "better-sqlite3";
import { DB_PATH, ensureDataDirExists } from "./config.js";

export function openDb(path: string = DB_PATH): Database.Database {
  if (path !== ":memory:") ensureDataDirExists();
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      client_id TEXT,
      gemini_live_assist_enabled INTEGER NOT NULL DEFAULT 0,
      consent_transcription INTEGER NOT NULL DEFAULT 0,
      consent_gemini INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS segments (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      track TEXT NOT NULL,
      speaker_label TEXT NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id)
    );
    CREATE INDEX IF NOT EXISTS idx_segments_session ON segments(session_id);

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      client_scope TEXT,
      status TEXT NOT NULL DEFAULT 'current',
      safe_to_share INTEGER NOT NULL DEFAULT 0,
      imported_at INTEGER NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS doc_chunks USING fts5(
      doc_id UNINDEXED,
      filename UNINDEXED,
      section UNINDEXED,
      client_scope UNINDEXED,
      status UNINDEXED,
      safe_to_share UNINDEXED,
      content
    );

    CREATE TABLE IF NOT EXISTS answer_log (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      question_text TEXT NOT NULL,
      category TEXT NOT NULL,
      one_liner TEXT,
      latency_ms INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id)
    );
  `);
}

/** Deletes everything for one meeting session: transcript segments and the answer log. Documents (reference material) are untouched. */
export function deleteSession(db: Database.Database, sessionId: string): void {
  const tx = db.transaction((id: string) => {
    db.prepare("DELETE FROM segments WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM answer_log WHERE session_id = ?").run(id);
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  });
  tx(sessionId);
}
