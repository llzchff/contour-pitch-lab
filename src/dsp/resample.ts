import { applyBiquadInPlace, lowpassCoeffs } from './biquad';

/** Q values for an 8th-order Butterworth split into four biquad sections. */
const BUTTERWORTH_8_Q = [0.5098, 0.6013, 0.9, 2.5629];

/** Mono downmix: plain average of all channels. */
export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return new Float32Array(channels[0]);
  const n = channels[0].length;
  const out = new Float32Array(n);
  const g = 1 / channels.length;
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] * g;
  return out;
}

/**
 * Sample-rate conversion. When downsampling, the signal is first band-limited
 * with a zero-phase 8th-order Butterworth low-pass at 0.45 × the target rate
 * (≈ 110 dB rejection of anything that could fold into the vocal band), then
 * linearly interpolated onto the new grid.
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return new Float32Array(input);
  let src = input;
  if (toRate < fromRate) {
    src = new Float32Array(input);
    const sections = BUTTERWORTH_8_Q.map((q) => lowpassCoeffs(fromRate, 0.45 * toRate, q));
    for (const c of sections) applyBiquadInPlace(src, c);
    for (const c of sections) applyBiquadInPlace(src, c, true);
  }
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor((src.length - 1) / ratio) + 1);
  const out = new Float32Array(outLen);
  const last = src.length - 1;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const k = Math.floor(pos);
    const frac = pos - k;
    const a = src[k];
    const b = k < last ? src[k + 1] : a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}
