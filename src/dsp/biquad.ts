/**
 * Minimal RBJ-cookbook biquads plus a zero-phase (forward–backward) vocal
 * bandpass built from a high-pass and a low-pass section.
 *
 * Running the cascade forwards and then backwards cancels the phase delay,
 * so pitch frames stay time-aligned with the source audio.
 */

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

const BUTTERWORTH_Q = Math.SQRT1_2;

function normalise(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): BiquadCoeffs {
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function highpassCoeffs(sampleRate: number, cutoffHz: number, q = BUTTERWORTH_Q): BiquadCoeffs {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  return normalise((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
}

export function lowpassCoeffs(sampleRate: number, cutoffHz: number, q = BUTTERWORTH_Q): BiquadCoeffs {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  return normalise((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
}

/** In-place Direct Form II Transposed. `reverse` processes the buffer back-to-front. */
export function applyBiquadInPlace(x: Float32Array, c: BiquadCoeffs, reverse = false): void {
  let z1 = 0;
  let z2 = 0;
  const n = x.length;
  for (let k = 0; k < n; k++) {
    const i = reverse ? n - 1 - k : k;
    const input = x[i];
    const out = c.b0 * input + z1;
    z1 = c.b1 * input - c.a1 * out + z2;
    z2 = c.b2 * input - c.a2 * out;
    x[i] = out;
  }
}

/**
 * Zero-phase vocal bandpass. Returns a new buffer; the input is untouched.
 * Effective slope is 24 dB/oct on each side (2nd order × forward/backward).
 */
export function vocalBandpass(input: Float32Array, sampleRate: number, lowHz: number, highHz: number): Float32Array {
  const nyquist = sampleRate / 2;
  const lo = Math.max(10, Math.min(lowHz, nyquist * 0.45));
  const hi = Math.max(lo * 1.5, Math.min(highHz, nyquist * 0.9));
  const hp = highpassCoeffs(sampleRate, lo);
  const lp = lowpassCoeffs(sampleRate, hi);
  const y = new Float32Array(input);
  applyBiquadInPlace(y, hp);
  applyBiquadInPlace(y, lp);
  applyBiquadInPlace(y, hp, true);
  applyBiquadInPlace(y, lp, true);
  return y;
}
