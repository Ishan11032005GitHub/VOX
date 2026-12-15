// Audio helpers for a more natural call: subtle room ambience on playback and a noise gate on the mic.

/** Quiet, filtered pink-noise "room tone" played under Vox's voice. Never routed into the mic stream. */
export type Ambience = { setSpeaking: (speaking: boolean) => void; setEnabled: (enabled: boolean) => void; stop: () => void };

const AMBIENCE_IDLE = 0.006;    // ~-44 dBFS: audible as room tone, far below speech
const AMBIENCE_SPEAKING = 0.0038; // ducked while Vox talks so the voice stays clear

function pinkNoiseBuffer(context: AudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, sumSq = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852; b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.016898;
      const value = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      data[i] = value; sumSq += value * value;
    }
    const rms = Math.sqrt(sumSq / length) || 1;
    // Normalise to RMS 1 and crossfade the loop seam.
    const fade = Math.floor(context.sampleRate * 0.25);
    for (let i = 0; i < length; i += 1) data[i] /= rms;
    for (let i = 0; i < fade; i += 1) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
  }
  return buffer;
}

export function createAmbience(context: AudioContext, destination: AudioNode = context.destination): Ambience {
  const source = context.createBufferSource();
  source.buffer = pinkNoiseBuffer(context, 9);
  source.loop = true;
  source.loopEnd = source.buffer.duration - 0.25;
  const highpass = context.createBiquadFilter();
  highpass.type = "highpass"; highpass.frequency.value = 110;
  const lowpass = context.createBiquadFilter();
  lowpass.type = "lowpass"; lowpass.frequency.value = 1600; lowpass.Q.value = 0.4;
  const gain = context.createGain();
  gain.gain.value = 0;
  // Slow, small drift so it sounds like a room rather than a fan.
  const drift = context.createOscillator();
  drift.frequency.value = 0.07;
  const driftDepth = context.createGain();
  driftDepth.gain.value = 0.0012;
  drift.connect(driftDepth).connect(gain.gain);
  source.connect(highpass).connect(lowpass).connect(gain).connect(destination);
  source.start(); drift.start();

  let enabled = true;
  let speaking = false;
  const apply = () => {
    const target = enabled ? (speaking ? AMBIENCE_SPEAKING : AMBIENCE_IDLE) : 0;
    gain.gain.setTargetAtTime(target, context.currentTime, speaking ? 0.08 : 0.6);
  };
  apply();
  return {
    setSpeaking(next) { if (next !== speaking) { speaking = next; apply(); } },
    setEnabled(next) { enabled = next; apply(); },
    stop() {
      try { source.stop(); drift.stop(); } catch { /* already stopped */ }
      source.disconnect(); drift.disconnect(); driftDepth.disconnect(); gain.disconnect();
    }
  };
}

/**
 * Adaptive noise gate for the outgoing mic signal. Tracks the background noise floor, passes speech,
 * attenuates steady noise, and raises its threshold while Vox is speaking so speaker echo
 * is not transcribed as the user. Loud speech still passes, so barge-in keeps working.
 */
export class MicNoiseGate {
  private floor = 0.004;
  private gain = 1;
  private hold = 0;
  private prevIn = 0;
  private prevOut = 0;
  /** True when the last chunk looked like the user speaking (above the current gate threshold). */
  speech = false;

  process(samples: Float32Array, sampleRate: number, playbackActive: boolean): Float32Array {
    const output = new Float32Array(samples.length);
    // One-pole high-pass (~90 Hz) removes rumble, desk thumps and mains hum.
    const alpha = 1 / (1 + 2 * Math.PI * 90 / sampleRate);
    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const value = alpha * (this.prevOut + samples[i] - this.prevIn);
      this.prevIn = samples[i]; this.prevOut = value;
      output[i] = value; sumSq += value * value;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
    // Floor falls quickly to quiet levels and rises slowly, so speech does not drag it up.
    this.floor = rms < this.floor ? this.floor * 0.7 + rms * 0.3 : this.floor * 1.015;
    this.floor = Math.min(Math.max(this.floor, 0.0008), 0.05);
    const threshold = playbackActive ? Math.max(this.floor * 5, 0.025) : Math.max(this.floor * 2.8, 0.008);
    this.speech = rms > threshold;
    if (this.speech) this.hold = playbackActive ? 2 : 5; else if (this.hold > 0) this.hold -= 1;
    const target = this.hold > 0 ? 1 : (playbackActive ? 0.02 : 0.08);
    const start = this.gain;
    // Open fast (~10 ms) so word onsets survive; close smoothly over the whole chunk.
    const rampLength = target > start ? Math.min(output.length, Math.round(sampleRate * 0.01)) : output.length;
    for (let i = 0; i < output.length; i += 1) output[i] *= i < rampLength ? start + (target - start) * (i / rampLength) : target;
    this.gain = target;
    return output;
  }

  reset() { this.speech = false; this.floor = 0.004; this.gain = 1; this.hold = 0; this.prevIn = 0; this.prevOut = 0; }
}

export function cleanUserName(value: string): string {
  return value.normalize("NFKC").replace(/[^\p{L}\p{M}\s.'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
}
