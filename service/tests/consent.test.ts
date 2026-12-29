import { describe, expect, it } from "vitest";
import { assertCanEnableGeminiLiveAssist, assertCanStartCapture, ConsentError } from "../src/privacy/consent.js";

describe("assertCanStartCapture", () => {
  it("throws if transcription consent was not confirmed", () => {
    expect(() => assertCanStartCapture({ transcription: false, gemini: false })).toThrow(ConsentError);
  });
  it("passes once confirmed", () => {
    expect(() => assertCanStartCapture({ transcription: true, gemini: false })).not.toThrow();
  });
});

describe("assertCanEnableGeminiLiveAssist", () => {
  it("throws without transcription consent", () => {
    expect(() => assertCanEnableGeminiLiveAssist({ transcription: false, gemini: true })).toThrow(ConsentError);
  });
  it("throws without gemini-specific consent even if transcription was agreed", () => {
    expect(() => assertCanEnableGeminiLiveAssist({ transcription: true, gemini: false })).toThrow(ConsentError);
  });
  it("passes once both are confirmed", () => {
    expect(() => assertCanEnableGeminiLiveAssist({ transcription: true, gemini: true })).not.toThrow();
  });
});
