// Microphone capture on the audio thread. Unlike ScriptProcessor (main thread), this keeps running
// when a phone turns its screen off or the tab is in the background, where the browser allows audio.
class MicCapture extends AudioWorkletProcessor {
  // 1024 samples is ~21 ms at a common 48 kHz device rate. Gemini recommends 20–40 ms chunks.
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("mic-capture", MicCapture);
