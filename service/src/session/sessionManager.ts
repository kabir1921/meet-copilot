import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { assertCanEnableGeminiLiveAssist, assertCanStartCapture, type ConsentState } from "../privacy/consent.js";

export type SessionPhase = "idle" | "capturing" | "paused" | "stopped";

export interface SessionOptions {
  clientId: string | null;
  /** Hard override - when true, Gemini is never reachable for this session no matter what else is set. */
  strictMode: boolean;
}

export class Session {
  readonly id: string = randomUUID();
  readonly startedAt: number = Date.now();
  endedAt: number | null = null;
  phase: SessionPhase = "idle";
  consent: ConsentState = { transcription: false, gemini: false };
  geminiLiveAssistEnabled = false; // always starts off; opt-in fresh every meeting

  constructor(readonly clientId: string | null, readonly strictMode: boolean) {}

  confirmTranscriptionConsent(): void {
    this.consent.transcription = true;
  }

  confirmGeminiConsent(): void {
    this.consent.gemini = true;
  }

  start(): void {
    assertCanStartCapture(this.consent);
    this.phase = "capturing";
  }

  pause(): void {
    if (this.phase === "capturing") this.phase = "paused";
  }

  resume(): void {
    assertCanStartCapture(this.consent);
    if (this.phase === "paused") this.phase = "capturing";
  }

  stop(): void {
    this.phase = "stopped";
    this.endedAt = Date.now();
    this.geminiLiveAssistEnabled = false;
  }

  /** Enabling Gemini Live Assist always requires fresh confirmation (see confirmGeminiConsent), and is refused outright in strict mode. */
  enableGeminiLiveAssist(): void {
    if (this.strictMode) {
      throw new Error("Gemini Live Assist is disabled by strict mode for this session.");
    }
    assertCanEnableGeminiLiveAssist(this.consent);
    this.geminiLiveAssistEnabled = true;
  }

  disableGeminiLiveAssist(): void {
    this.geminiLiveAssistEnabled = false;
  }
}

export function persistSessionStart(db: Database.Database, session: Session): void {
  db.prepare(
    "INSERT INTO sessions (id, started_at, client_id, gemini_live_assist_enabled, consent_transcription, consent_gemini) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(session.id, session.startedAt, session.clientId, 0, session.consent.transcription ? 1 : 0, 0);
}

export function persistSessionUpdate(db: Database.Database, session: Session): void {
  db.prepare(
    "UPDATE sessions SET ended_at = ?, gemini_live_assist_enabled = ?, consent_transcription = ?, consent_gemini = ? WHERE id = ?"
  ).run(
    session.endedAt,
    session.geminiLiveAssistEnabled ? 1 : 0,
    session.consent.transcription ? 1 : 0,
    session.consent.gemini ? 1 : 0,
    session.id
  );
}
