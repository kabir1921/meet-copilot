import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { Session, persistSessionStart } from "../src/session/sessionManager.js";
import { deleteSession, exportSession } from "../src/session/export.js";

let db: Database.Database;
let session: Session;

beforeEach(() => {
  db = openDb(":memory:");
  session = new Session("acme", false);
  session.confirmTranscriptionConsent();
  session.start();
  persistSessionStart(db, session);

  db.prepare("INSERT INTO segments (id, session_id, track, speaker_label, start_ms, end_ms, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("seg1", session.id, "remote", "Remote speaker", 0, 1000, "Hello", "final", Date.now());
  db.prepare("INSERT INTO answer_log (id, session_id, question_text, category, one_liner, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run("ans1", session.id, "What is 2+2?", "arithmetic", "2+2 = 4", 50, Date.now());
});

describe("exportSession", () => {
  it("exports the session's segments and answers", () => {
    const exported = exportSession(db, session.id);
    expect(exported.sessionId).toBe(session.id);
    expect(exported.clientId).toBe("acme");
    expect(exported.segments).toHaveLength(1);
    expect(exported.answers).toHaveLength(1);
  });

  it("throws for an unknown session id", () => {
    expect(() => exportSession(db, "nope")).toThrow();
  });
});

describe("deleteSession", () => {
  it("removes the session, its segments, and its answer log", () => {
    deleteSession(db, session.id);
    expect(() => exportSession(db, session.id)).toThrow();
    const segCount = db.prepare("SELECT COUNT(*) as n FROM segments WHERE session_id = ?").get(session.id) as { n: number };
    expect(segCount.n).toBe(0);
  });
});
