// AudioWorkletProcessor: downsamples incoming audio to 16kHz mono PCM16 and
// posts fixed-size chunks back to the main thread. Runs entirely in-process
// (no network access from a worklet is even possible) - this is pure signal
// processing, nothing here can leak audio anywhere.
class PcmExtractorProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.carry = 0; // fractional position for simple linear resampling
    this.outBuffer = [];
    this.chunkSize = 4000; // ~250ms at 16kHz
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    let pos = this.carry;
    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const sample = channel[Math.min(idx, channel.length - 1)];
      const clamped = Math.max(-1, Math.min(1, sample));
      this.outBuffer.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
      pos += this.ratio;
    }
    this.carry = pos - channel.length;

    if (this.outBuffer.length >= this.chunkSize) {
      const toSend = this.outBuffer.splice(0, this.outBuffer.length);
      const int16 = new Int16Array(toSend.length);
      for (let i = 0; i < toSend.length; i++) int16[i] = toSend[i];
      this.port.postMessage(int16, [int16.buffer]);
    }

    return true;
  }
}

registerProcessor("pcm-extractor", PcmExtractorProcessor);
