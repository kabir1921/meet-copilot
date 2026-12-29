import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { WhisperCppEngine, DEFAULT_WHISPER_OPTIONS } from "../src/stt/WhisperCppEngine.js";
import type { SttSegmentEvent } from "../src/stt/SttEngine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODEL_PATH = join(__dirname, "..", "vendor", "models", "ggml-base.en.bin");
const SERVER_BIN = process.env.WHISPER_CPP_BIN ?? "/opt/homebrew/bin/whisper-server";
const SAMPLE_WAV = join(__dirname, "..", "..", "fixtures", "audio", "sample-speech.wav");

const canRunLive = existsSync(MODEL_PATH) && existsSync(SERVER_BIN) && existsSync(SAMPLE_WAV);

/** Reads a plain 16kHz mono 16-bit PCM WAV (as produced by afconvert -d LEI16@16000 -c 1) and returns its sample data. */
function readPcm16Wav(path: string): Int16Array {
  const buffer = readFileSync(path);
  // Standard 44-byte header for an uncompressed PCM WAV with no extra chunks.
  const dataStart = 44;
  const dataBuffer = buffer.subarray(dataStart);
  return new Int16Array(dataBuffer.buffer, dataBuffer.byteOffset, Math.floor(dataBuffer.byteLength / 2));
}

// This is the ONLY test in the suite that exercises the real whisper.cpp
// binary end-to-end. It's skipped automatically on any machine without the
// model/binary present (CI included) - everything else in this test suite
// runs against the fixture engine and never needs whisper.cpp installed.
describe.skipIf(!canRunLive)("WhisperCppEngine (real whisper.cpp)", () => {
  it("transcribes a real utterance pushed as PCM16 and finalizes on silence", async () => {
    const engine = new WhisperCppEngine({
      ...DEFAULT_WHISPER_OPTIONS,
      serverBinPath: SERVER_BIN,
      modelPath: MODEL_PATH,
      port: 8767,
    });

    const events: SttSegmentEvent[] = [];
    engine.onSegment((e) => events.push(e));

    await engine.start();
    try {
      const sampleRate = 16000;
      const speech = readPcm16Wav(SAMPLE_WAV);
      const silenceSamples = Math.floor(sampleRate * 0.8); // 800ms of trailing silence to trigger the cut
      const silence = new Int16Array(silenceSamples);

      const chunkSize = 1600; // 100ms chunks, like a real streaming source
      for (let i = 0; i < speech.length; i += chunkSize) {
        engine.pushAudio("remote", speech.slice(i, i + chunkSize));
      }
      for (let i = 0; i < silence.length; i += chunkSize) {
        engine.pushAudio("remote", silence.slice(i, i + chunkSize));
      }

      // Give the real transcription call (and the silence-triggered flush) time to complete.
      await new Promise((resolve) => setTimeout(resolve, 3000));

      expect(events.length).toBeGreaterThanOrEqual(1);
      const finalEvent = events[0];
      expect(finalEvent.track).toBe("remote");
      expect(finalEvent.speakerLabel).toBe("Remote speaker");
      expect(finalEvent.status).toBe("final");
      // Real whisper.cpp output on real (synthesized) speech - allow for minor
      // punctuation/casing variance but the actual words must be there.
      expect(finalEvent.text.toLowerCase()).toContain("pricing");
      expect(finalEvent.text.toLowerCase()).toContain("standard plan");
    } finally {
      await engine.stop();
    }
  }, 20000);
});

describe("WhisperCppEngine live test gating", () => {
  it("documents why this suite is conditional", () => {
    if (!canRunLive) {
      // eslint-disable-next-line no-console
      console.log(
        `Skipping real whisper.cpp test: model present=${existsSync(MODEL_PATH)}, binary present=${existsSync(SERVER_BIN)}`
      );
    }
    expect(true).toBe(true);
  });
});
