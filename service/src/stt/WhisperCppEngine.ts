import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFile, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Track } from "../transcript/types.js";
import type { SttEngine, SttSegmentEvent } from "./SttEngine.js";

export interface WhisperCppEngineOptions {
  /** Path to the whisper.cpp `whisper-server` binary, e.g. from `brew install whisper-cpp`. Not bundled or auto-installed. */
  serverBinPath: string;
  /** Path to a ggml model file (e.g. ggml-base.en.bin). Not bundled or auto-downloaded. */
  modelPath: string;
  /** Loopback-only port for the whisper.cpp server - never exposed beyond 127.0.0.1. */
  port: number;
  /** Silence duration that closes an utterance and triggers transcription. */
  silenceMs: number;
  /** RMS energy threshold below which audio is considered silence. Tune per mic/system audio levels. */
  silenceRmsThreshold: number;
  sampleRateHz: number;
}

export const DEFAULT_WHISPER_OPTIONS: Omit<WhisperCppEngineOptions, "serverBinPath" | "modelPath"> = {
  port: 8766,
  silenceMs: 600,
  silenceRmsThreshold: 400,
  sampleRateHz: 16000,
};

function pcm16ToWavBuffer(samples: Int16Array, sampleRateHz: number): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRateHz, 24);
  buffer.writeUInt32LE(sampleRateHz * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buffer;
}

function rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

interface TrackBuffer {
  samples: number[];
  silenceRunMs: number;
  hasSpeech: boolean;
  labelCounter: number;
}

/**
 * Real offline STT via a long-lived whisper.cpp `whisper-server` process
 * (bound to 127.0.0.1 only, same as the rest of this service), so the model
 * stays loaded ("preload before the call") instead of reloading per
 * utterance. Utterances are cut locally with simple energy-based silence
 * detection, written to a short-lived temp WAV, POSTed to the local server's
 * /inference endpoint, then the temp file is deleted immediately.
 *
 * Not installed or invoked automatically - see README "Real offline
 * transcription" for the explicit opt-in install step.
 */
export class WhisperCppEngine implements SttEngine {
  private process: ChildProcessWithoutNullStreams | null = null;
  private callbacks: ((event: SttSegmentEvent) => void)[] = [];
  private buffers: Record<Track, TrackBuffer> = {
    me: { samples: [], silenceRunMs: 0, hasSpeech: false, labelCounter: 0 },
    remote: { samples: [], silenceRunMs: 0, hasSpeech: false, labelCounter: 0 },
  };
  private tmpDir: string | null = null;

  constructor(private readonly opts: WhisperCppEngineOptions) {}

  async start(): Promise<void> {
    this.tmpDir = await mkdtemp(join(tmpdir(), "meet-copilot-whisper-"));

    const proc = spawn(this.opts.serverBinPath, [
      "--host", "127.0.0.1",
      "--port", String(this.opts.port),
      "--model", this.opts.modelPath,
    ]);
    this.process = proc;

    // whisper-server's own stdio buffering is fully-buffered (not line-buffered)
    // once stdout/stderr are piped rather than a TTY, so it can hold its
    // "listening" log in an internal buffer for a long time (observed: only
    // flushing on process exit). Scraping stdout for readiness is therefore
    // unreliable regardless of how carefully it's parsed - poll the HTTP
    // server directly instead, which is accurate no matter how the child
    // buffers its own output. We still capture output for error reporting.
    let buffered = "";
    proc.stdout.on("data", (d: Buffer) => (buffered += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (buffered += d.toString()));

    let exited: number | null | undefined;
    proc.on("exit", (code) => {
      exited = code;
    });

    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (exited !== undefined) {
        throw new Error(`whisper-server exited with code ${exited} before it started listening. Output: ${buffered.slice(-2000)}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${this.opts.port}/`);
        if (res.status < 500) return; // server is up and answering, regardless of the exact status code
      } catch {
        // Not up yet - keep polling.
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`whisper-server did not start listening within 60s. Output so far: ${buffered.slice(-2000)}`);
  }

  async stop(): Promise<void> {
    this.process?.kill();
    this.process = null;
    if (this.tmpDir) await rm(this.tmpDir, { recursive: true, force: true }).catch(() => {});
    this.tmpDir = null;
    this.buffers = {
      me: { samples: [], silenceRunMs: 0, hasSpeech: false, labelCounter: 0 },
      remote: { samples: [], silenceRunMs: 0, hasSpeech: false, labelCounter: 0 },
    };
  }

  onSegment(cb: (event: SttSegmentEvent) => void): void {
    this.callbacks.push(cb);
  }

  pushAudio(track: Track, pcm16: Int16Array): void {
    const buf = this.buffers[track];
    const chunkMs = (pcm16.length / this.opts.sampleRateHz) * 1000;
    const energy = rms(pcm16);

    buf.samples.push(...pcm16);

    if (energy < this.opts.silenceRmsThreshold) {
      buf.silenceRunMs += chunkMs;
    } else {
      buf.silenceRunMs = 0;
      buf.hasSpeech = true;
    }

    if (buf.hasSpeech && buf.silenceRunMs >= this.opts.silenceMs) {
      void this.flushUtterance(track);
    }
  }

  private async flushUtterance(track: Track): Promise<void> {
    const buf = this.buffers[track];
    const samples = new Int16Array(buf.samples);
    buf.samples = [];
    buf.silenceRunMs = 0;
    buf.hasSpeech = false;
    if (samples.length < this.opts.sampleRateHz * 0.3) return; // too short to bother transcribing

    const startMs = Date.now();
    const text = await this.transcribe(samples);
    const endMs = Date.now();
    if (!text.trim()) return;

    const speakerLabel = track === "me" ? "Me" : this.remoteSpeakerLabel(track);
    const event: SttSegmentEvent = { track, speakerLabel, startMs, endMs, text: text.trim(), status: "final" };
    for (const cb of this.callbacks) cb(event);
  }

  private remoteSpeakerLabel(_track: Track): string {
    // No speaker-diarization model is wired up in v1: every unattributed remote voice is labeled
    // "Remote speaker" rather than guessing an identity.
    return "Remote speaker";
  }

  private async transcribe(samples: Int16Array): Promise<string> {
    if (!this.tmpDir) throw new Error("WhisperCppEngine not started");
    const wavPath = join(this.tmpDir, `${randomUUID()}.wav`);
    await writeFile(wavPath, pcm16ToWavBuffer(samples, this.opts.sampleRateHz));
    try {
      const form = new FormData();
      form.append("file", new Blob([await import("node:fs").then((fs) => fs.readFileSync(wavPath))]), "utterance.wav");
      form.append("response_format", "text");
      const res = await fetch(`http://127.0.0.1:${this.opts.port}/inference`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`whisper-server returned ${res.status}`);
      return await res.text();
    } finally {
      await rm(wavPath, { force: true }).catch(() => {});
    }
  }
}
