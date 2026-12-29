import { describe, expect, it } from "vitest";
import { Session } from "../src/session/sessionManager.js";
import { ConsentError } from "../src/privacy/consent.js";

describe("Session", () => {
  it("refuses to start capture without transcription consent", () => {
    const s = new Session(null, false);
    expect(() => s.start()).toThrow(ConsentError);
  });

  it("starts once consent is confirmed", () => {
    const s = new Session(null, false);
    s.confirmTranscriptionConsent();
    s.start();
    expect(s.phase).toBe("capturing");
  });

  it("pause/resume/stop transitions work as expected", () => {
    const s = new Session(null, false);
    s.confirmTranscriptionConsent();
    s.start();
    s.pause();
    expect(s.phase).toBe("paused");
    s.resume();
    expect(s.phase).toBe("capturing");
    s.stop();
    expect(s.phase).toBe("stopped");
    expect(s.endedAt).not.toBeNull();
  });

  it("Gemini Live Assist starts off and refuses to enable without its own consent", () => {
    const s = new Session(null, false);
    s.confirmTranscriptionConsent();
    s.start();
    expect(s.geminiLiveAssistEnabled).toBe(false);
    expect(() => s.enableGeminiLiveAssist()).toThrow(ConsentError);
    expect(s.geminiLiveAssistEnabled).toBe(false);
  });

  it("enables Gemini Live Assist once gemini-specific consent is confirmed", () => {
    const s = new Session(null, false);
    s.confirmTranscriptionConsent();
    s.start();
    s.confirmGeminiConsent();
    expect(() => s.enableGeminiLiveAssist()).not.toThrow();
    expect(s.geminiLiveAssistEnabled).toBe(true);
  });

  it("strict mode refuses to enable Gemini Live Assist outright", () => {
    const s = new Session(null, true);
    s.confirmTranscriptionConsent();
    s.start();
    expect(() => s.enableGeminiLiveAssist()).toThrow(/strict mode/i);
  });

  it("stopping a session turns Gemini Live Assist back off, so it never carries over to the next meeting", () => {
    const s = new Session(null, false);
    s.confirmTranscriptionConsent();
    s.start();
    s.confirmGeminiConsent();
    s.enableGeminiLiveAssist();
    s.stop();
    expect(s.geminiLiveAssistEnabled).toBe(false);
  });
});
