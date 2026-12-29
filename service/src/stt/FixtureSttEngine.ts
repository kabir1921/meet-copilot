import type { Track } from "../transcript/types.js";
import type { SttEngine, SttSegmentEvent } from "./SttEngine.js";

export interface FixtureSegmentSpec {
  track: Track;
  speakerLabel: string;
  startMs: number;
  endMs: number;
  text: string;
  status: "draft" | "final" | "gap";
}

/**
 * Replays a fixed, timestamped fixture transcript instead of real audio.
 * Used for the no-install demo (fixtures/transcript.sample.json) and for
 * deterministic integration tests. Implements the same SttEngine interface
 * the real whisper.cpp engine will, so swapping engines touches nothing else.
 */
export class FixtureSttEngine implements SttEngine {
  private callbacks: ((event: SttSegmentEvent) => void)[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;

  constructor(private readonly segments: FixtureSegmentSpec[], private readonly speedMultiplier = 1) {}

  async start(): Promise<void> {
    this.running = true;
    for (const seg of this.segments) {
      const delay = seg.startMs / this.speedMultiplier;
      const timer = setTimeout(() => {
        if (!this.running) return;
        const event: SttSegmentEvent = { ...seg };
        for (const cb of this.callbacks) cb(event);
      }, delay);
      this.timers.push(timer);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  pushAudio(_track: Track, _pcm16: Int16Array): void {
    // Fixture engine ignores real audio entirely.
  }

  onSegment(cb: (event: SttSegmentEvent) => void): void {
    this.callbacks.push(cb);
  }
}
