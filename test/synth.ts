/** Deterministic synthetic "voice" generators for DSP tests. */

export const SR = 22050;

export interface Segment {
  /** MIDI pitch (fractional allowed) or null for silence. */
  midi: number | null;
  seconds: number;
}

export interface VoiceOptions {
  harmonics?: number;
  vibratoCents?: number;
  vibratoHz?: number;
  /** Seconds of linear pitch glide at the start of each voiced segment from the previous pitch. */
  glide?: number;
  noise?: number;
  amplitude?: number;
}

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Simple LCG so noise is reproducible. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

/**
 * Harmonic-rich tone (1/k amplitude rolloff, like a buzzy glottal source),
 * with optional vibrato, glides between notes, short fades and additive noise.
 */
export function voice(segments: Segment[], opts: VoiceOptions = {}): Float32Array {
  const { harmonics = 8, vibratoCents = 0, vibratoHz = 5.5, glide = 0, noise = 0, amplitude = 0.4 } = opts;
  const total = Math.round(segments.reduce((a, s) => a + s.seconds, 0) * SR);
  const out = new Float32Array(total);
  const rand = rng(7);
  let phase = 0;
  let idx = 0;
  let prevMidi: number | null = null;
  const fade = Math.round(0.008 * SR);

  for (const seg of segments) {
    const n = Math.round(seg.seconds * SR);
    if (seg.midi === null) {
      idx += n;
      prevMidi = null;
      continue;
    }
    const glideN = prevMidi !== null ? Math.round(glide * SR) : 0;
    for (let i = 0; i < n && idx < total; i++, idx++) {
      let m = seg.midi;
      if (i < glideN && prevMidi !== null) m = prevMidi + (seg.midi - prevMidi) * (i / glideN);
      m += (vibratoCents / 100) * Math.sin((2 * Math.PI * vibratoHz * idx) / SR);
      phase += (2 * Math.PI * midiToHz(m)) / SR;
      let v = 0;
      for (let k = 1; k <= harmonics; k++) v += Math.sin(k * phase) / k;
      const env = Math.min(1, i / fade, (n - i) / fade);
      out[idx] = amplitude * 0.6 * v * env;
    }
    prevMidi = seg.midi;
  }
  if (noise > 0) for (let i = 0; i < total; i++) out[i] += noise * rand();
  return out;
}

export function sine(hz: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

export function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
}
