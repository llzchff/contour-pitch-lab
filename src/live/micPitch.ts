import { getAudioContext } from '../audio/decoder';
import { nextPow2 } from '../dsp/fft';
import { YinDetector } from '../dsp/yin';

/**
 * Real-time pitch from the microphone, entirely in the tab.
 *
 *   getUserMedia (no echo cancellation / noise suppression / AGC, which bend pitch)
 *     → high-pass 60 Hz → low-pass 1.4 kHz → AnalyserNode
 *
 * The analyser always holds the newest samples, so `sample()` is simply called
 * once per animation frame: it runs YIN (with its octave guard) on the latest
 * ~40 ms and gates by input level. A frame that jumps away from the median of
 * the last few estimates (an octave blip) is replaced by that median, so blips
 * never reach the screen while vibrato keeps its full swing. No
 * AudioWorklet module is needed, which keeps the single-file build working
 * from disk. The mic is never connected to the speakers, so it can't feed back.
 */

export type MicStatus = 'off' | 'requesting' | 'on' | 'denied' | 'unavailable' | 'error';

export interface PitchSample {
  /** Seconds (performance clock). */
  t: number;
  /** Fractional MIDI note against the A4 reference; NaN when nothing is sung. */
  midi: number;
  /** Hz, 0 when unvoiced. */
  freq: number;
  /** 0–1: how periodic the frame is (1 = perfectly). */
  clarity: number;
  /** Input level in dBFS. */
  db: number;
}

/** Level below which input counts as silence. */
export const SENSITIVITY_DB = { low: -38, medium: -48, high: -58 } as const;
export type Sensitivity = keyof typeof SENSITIVITY_DB;

export class MicError extends Error {
  constructor(
    readonly status: Exclude<MicStatus, 'off' | 'requesting' | 'on'>,
    message: string,
  ) {
    super(message);
    this.name = 'MicError';
  }
}

/** Turns a getUserMedia failure into something a singer can act on. */
export function describeMicError(err: unknown): MicError {
  if (err instanceof MicError) return err;
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicError(
      'denied',
      'Microphone access was blocked. Allow the microphone for this page (the icon at the left of the address bar, or the browser’s site settings), then try again.',
    );
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new MicError('unavailable', 'No microphone was found. Plug one in or pick another input, then try again.');
  if (name === 'NotReadableError' || name === 'AbortError') return new MicError('error', 'The microphone is busy or failed to start. Close other apps using it and try again.');
  return new MicError('error', `The microphone couldn't start: ${err instanceof Error ? err.message : String(err)}`);
}

const MEDIAN_SPAN = 5;
const MEDIAN_MAX_AGE = 0.12; // s
const MIN_HZ = 65;
const MAX_HZ = 1250;

export class MicPitchEngine {
  /** A4 reference in Hz (note names and cents follow it). */
  a4 = 440;
  /** Silence gate in dBFS. */
  gateDb: number = SENSITIVITY_DB.medium;

  private stream: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(0);
  private yin: YinDetector | null = null;
  private recent: { t: number; m: number }[] = [];
  private endedHandler: (() => void) | null = null;

  get active(): boolean {
    return this.stream !== null;
  }

  /** Called when the input disappears (device unplugged, permission revoked). */
  onEnded: (() => void) | null = null;

  async start(deviceId?: string | null): Promise<{ label: string; deviceId: string | null }> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicError(
        'unavailable',
        window.isSecureContext
          ? 'This browser has no microphone support.'
          : 'The microphone needs a secure page: open the app from disk (Contour.html), from localhost, or over https.',
      );
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
    } catch (err) {
      throw describeMicError(err);
    }
    const ctx = getAudioContext();
    if (ctx.state !== 'running') await ctx.resume();

    const src = ctx.createMediaStreamSource(stream);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 60;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const yin = new YinDetector({ sampleRate: ctx.sampleRate, minFreqHz: MIN_HZ, maxFreqHz: MAX_HZ, threshold: 0.18, integrationSeconds: 0.02 });
    const an = ctx.createAnalyser();
    an.fftSize = Math.max(2048, nextPow2(yin.frameLength));
    an.smoothingTimeConstant = 0;
    src.connect(hp).connect(lp).connect(an);

    this.stream = stream;
    this.nodes = [src, hp, lp, an];
    this.analyser = an;
    this.yin = yin;
    this.buf = new Float32Array(an.fftSize);
    this.recent = [];

    const track = stream.getAudioTracks()[0];
    this.endedHandler = () => {
      this.stop();
      this.onEnded?.();
    };
    track?.addEventListener('ended', this.endedHandler);
    return { label: track?.label || 'Microphone', deviceId: track?.getSettings().deviceId ?? null };
  }

  stop(): void {
    const track = this.stream?.getAudioTracks()[0];
    if (track && this.endedHandler) track.removeEventListener('ended', this.endedHandler);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.nodes.forEach((n) => n.disconnect());
    this.stream = null;
    this.nodes = [];
    this.analyser = null;
    this.yin = null;
    this.recent = [];
    this.endedHandler = null;
  }

  /** Analyses the newest window. Call once per animation frame while active. */
  sample(t: number): PitchSample {
    const an = this.analyser;
    const yin = this.yin;
    if (!an || !yin) return { t, midi: Number.NaN, freq: 0, clarity: 0, db: -Infinity };
    an.getFloatTimeDomainData(this.buf);
    const off = this.buf.length - yin.frameLength;
    let sum = 0;
    for (let i = off; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    const db = 10 * Math.log10(sum / yin.frameLength + 1e-20);

    while (this.recent.length && t - this.recent[0].t > MEDIAN_MAX_AGE) this.recent.shift();
    if (db < this.gateDb) return { t, midi: Number.NaN, freq: 0, clarity: 0, db };

    const est = yin.detect(this.buf, off);
    if (!est.voiced || est.freq < MIN_HZ || est.freq > MAX_HZ) return { t, midi: Number.NaN, freq: 0, clarity: 1 - est.aperiodicity, db };

    const raw = 69 + 12 * Math.log2(est.freq / this.a4);
    this.recent.push({ t, m: raw });
    if (this.recent.length > MEDIAN_SPAN) this.recent.shift();
    const sorted = this.recent.map((r) => r.m).sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    // Keep the raw estimate (so vibrato keeps its full swing) unless it jumps
    // away from the recent median, as an octave blip does; a real note change
    // passes once the median catches up a couple of frames later.
    const midi = Math.abs(raw - med) > 0.7 ? med : raw;
    return { t, midi, freq: this.a4 * 2 ** ((midi - 69) / 12), clarity: Math.max(0, 1 - est.aperiodicity), db };
  }
}

export const micEngine = new MicPitchEngine();
