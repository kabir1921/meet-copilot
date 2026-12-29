export interface ConsentState {
  /** Participants have confirmed they agree to being transcribed. Required before any audio capture starts. */
  transcription: boolean;
  /** Participants have additionally confirmed they agree to Gemini Live Assist being used this meeting. */
  gemini: boolean;
}

export const GEMINI_DISCLOSURE_TEXT =
  "Turning this on sends the detected question, and a few recent lines of context needed to understand it " +
  "(plus any reference snippet you've separately marked 'safe to share'), to Google's Gemini API over the internet. " +
  "Your full transcript, notes, and client files are never sent. This resets to off for every new meeting.";

export class ConsentError extends Error {}

export function assertCanStartCapture(consent: ConsentState): void {
  if (!consent.transcription) {
    throw new ConsentError("Capture cannot start until participants have agreed to transcription.");
  }
}

export function assertCanEnableGeminiLiveAssist(consent: ConsentState): void {
  if (!consent.transcription) {
    throw new ConsentError("Transcription consent is required before Gemini Live Assist can be considered.");
  }
  if (!consent.gemini) {
    throw new ConsentError("Gemini Live Assist requires explicit confirmation that everyone has agreed to its use, every meeting.");
  }
}
