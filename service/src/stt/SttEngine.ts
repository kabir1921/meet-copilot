import type { Track } from "../transcript/types.js";

export interface SttSegmentEvent {
  track: Track;
  speakerLabel: string;
  startMs: number;
  endMs: number;
  text: string;
  status: "draft" | "final" | "gap";
}

/**
 * Engine and runtime are swappable: this interface is implemented by the
 * fixture engine (demo/tests, no audio needed) and by the real whisper.cpp
 * engine (src/stt/WhisperCppEngine.ts). Nothing else in the codebase depends
 * on which one is running.
 */
export interface SttEngine {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Feed raw PCM16 mono audio for one track. No-op for the fixture engine. */
  pushAudio(track: Track, pcm16: Int16Array): void;
  onSegment(cb: (event: SttSegmentEvent) => void): void;
}
