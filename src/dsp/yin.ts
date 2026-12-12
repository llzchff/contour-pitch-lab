import { FFT, nextPow2 } from './fft';

/**
 * YIN fundamental-frequency estimator (de Cheveigné & Kawahara, 2002).
 *
 * The squared-difference function is computed in O(N log N) per frame:
 *   d(τ) = Σ x[j]² + Σ x[j+τ]² − 2·Σ x[j]·x[j+τ]
 * where the energy terms come from a prefix sum and the cross term is a
 * single packed complex FFT correlation (two real signals in one FFT).
 */

export interface YinConfig {
  sampleRate: number;
  minFreqHz: number;
  maxFreqHz: number;
  /** Absolute threshold on the cumulative mean normalized difference. */
  threshold: number;
  /** Integration window in seconds (≥ one period of minFreq is enforced). */
  integrationSeconds?: number;
}

export interface YinEstimate {
  /** Hz, 0 when unvoiced. */
  freq: number;
  /** Interpolated lag in samples (best candidate, even if unvoiced). */
  tau: number;
  /** CMND value at the chosen lag — 0 is perfectly periodic. */
  aperiodicity: number;
  voiced: boolean;
}

export class YinDetector {
  readonly sampleRate: number;
  readonly tauMin: number;
  readonly tauMax: number;
  /** Integration window W. */
  readonly window: number;
  /** Samples required per frame: W + tauMax. */
  readonly frameLength: number;
  readonly threshold: number;

  private readonly fft: FFT;
  private readonly n: number;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly pRe: Float64Array;
  private readonly pIm: Float64Array;
  private readonly prefix: Float64Array;
  private readonly diff: Float64Array;
  private readonly cmnd: Float64Array;

  constructor(cfg: YinConfig) {
    const { sampleRate, minFreqHz, maxFreqHz, threshold } = cfg;
    this.sampleRate = sampleRate;
    this.threshold = threshold;
    this.tauMin = Math.max(2, Math.floor(sampleRate / maxFreqHz));
    this.tauMax = Math.max(this.tauMin + 2, Math.ceil(sampleRate / minFreqHz));
    const integration = Math.round(sampleRate * (cfg.integrationSeconds ?? 0.025));
    this.window = Math.max(this.tauMax, integration);
    this.frameLength = this.window + this.tauMax;
    this.n = nextPow2(this.frameLength);
    this.fft = new FFT(this.n);
    this.re = new Float64Array(this.n);
    this.im = new Float64Array(this.n);
    this.pRe = new Float64Array(this.n);
    this.pIm = new Float64Array(this.n);
    this.prefix = new Float64Array(this.frameLength + 1);
    this.diff = new Float64Array(this.tauMax + 1);
    this.cmnd = new Float64Array(this.tauMax + 1);
  }

  /** `frame` must hold at least `frameLength` samples starting at `offset`. */
  detect(frame: Float32Array, offset = 0): YinEstimate {
    const { n, re, im, pRe, pIm, prefix, diff, cmnd, window: W, tauMax, frameLength } = this;

    // Pack a = x[0..W) into the real part and b = x[0..W+τmax) into the imaginary part.
    prefix[0] = 0;
    for (let j = 0; j < frameLength; j++) {
      const v = frame[offset + j];
      re[j] = j < W ? v : 0;
      im[j] = v;
      prefix[j + 1] = prefix[j] + v * v;
    }
    re.fill(0, frameLength);
    im.fill(0, frameLength);

    const e0 = prefix[W];
    if (e0 <= 1e-12) return { freq: 0, tau: 0, aperiodicity: 1, voiced: false };

    this.fft.transform(re, im);

    // Unpack A, B from Z = A + iB, form conj(A)·B, and store its conjugate so a
    // forward FFT yields the (scaled, conjugated) inverse.
    for (let k = 0; k < n; k++) {
      const kk = (n - k) & (n - 1);
      const zr = re[k];
      const zi = im[k];
      const cr = re[kk];
      const ci = -im[kk];
      const ar = 0.5 * (zr + cr);
      const ai = 0.5 * (zi + ci);
      const br = 0.5 * (zi - ci);
      const bi = -0.5 * (zr - cr);
      pRe[k] = ar * br + ai * bi;
      pIm[k] = -(ar * bi - ai * br);
    }
    this.fft.transform(pRe, pIm);
    const invN = 1 / n;

    // Difference function.
    diff[0] = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      const corr = pRe[tau] * invN;
      const eTau = prefix[tau + W] - prefix[tau];
      const d = e0 + eTau - 2 * corr;
      diff[tau] = d > 0 ? d : 0;
    }

    // Cumulative mean normalized difference.
    cmnd[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      running += diff[tau];
      cmnd[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
    }

    // Absolute threshold: first dip below threshold, then slide to its local minimum.
    let tau = -1;
    for (let t = this.tauMin; t <= tauMax; t++) {
      if (cmnd[t] < this.threshold) {
        while (t + 1 <= tauMax && cmnd[t + 1] < cmnd[t]) t++;
        tau = t;
        break;
      }
    }

    let voiced = true;
    if (tau >= 0) tau = this.correctOctave(tau);
    if (tau < 0) {
      voiced = false;
      let best = this.tauMin;
      for (let t = this.tauMin + 1; t <= tauMax; t++) if (cmnd[t] < cmnd[best]) best = t;
      tau = best;
    }

    // Parabolic interpolation on the raw difference function for sub-sample lag.
    let refined = tau;
    if (tau > 1 && tau < tauMax) {
      const s0 = diff[tau - 1];
      const s1 = diff[tau];
      const s2 = diff[tau + 1];
      const denom = s0 - 2 * s1 + s2;
      if (denom > 0) {
        const shift = (0.5 * (s0 - s2)) / denom;
        if (Math.abs(shift) <= 1) refined = tau + shift;
      }
    }

    const aperiodicity = Math.min(1, Math.max(0, cmnd[tau]));
    return {
      freq: voiced ? this.sampleRate / refined : 0,
      tau: refined,
      aperiodicity,
      voiced,
    };
  }

  /**
   * Octave-up guard. When a formant boosts the 2nd harmonic and the bandpass
   * removes the higher ones, the first dip under the threshold can sit at half
   * the true period. A genuine period never has a *much deeper* dip at 2τ
   * (vibrato and jitter only make 2τ worse), so a clearly deeper dip there
   * means the real fundamental is an octave lower.
   */
  private correctOctave(tau: number): number {
    const { cmnd, tauMax } = this;
    const lo = Math.floor(2 * tau * 0.96);
    const hi = Math.min(tauMax, Math.ceil(2 * tau * 1.04));
    if (lo > tauMax) return tau;
    let best = lo;
    for (let t = lo + 1; t <= hi; t++) if (cmnd[t] < cmnd[best]) best = t;
    const here = cmnd[tau];
    const there = cmnd[best];
    return there < here * OCTAVE_RATIO && here - there > OCTAVE_MARGIN ? best : tau;
  }
}

/** The 2τ dip must be at most this fraction of the τ dip… */
const OCTAVE_RATIO = 0.5;
/** …and lower by at least this much in absolute CMND terms. */
const OCTAVE_MARGIN = 0.04;
