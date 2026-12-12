import type { AnalysisParams, AnalysisResult, AnalysisStage, AnalysisSummary, NoteBlock, PitchTrack } from '../types/audio';
import { vocalBandpass } from './biquad';
import { medianFilterVoiced, removeShortRuns, trimEdgeJumps } from './median';
import { hzToMidi, midiToHz } from './pitch';
import { segmentNotes } from './segmentation';
import { YinDetector } from './yin';

/** Analysis runs on mono PCM resampled to this rate (plenty for an 80–1100 Hz F0 search). */
export const ANALYSIS_SAMPLE_RATE = 22050;

export const DEFAULT_PARAMS: AnalysisParams = {
  minFreqHz: 80,
  maxFreqHz: 1100,
  confidenceThreshold: 0.15,
  hopSize: 128, // ≈ 5.8 ms at 22.05 kHz
  minNoteDurationMs: 60,
  medianFilterWindow: 5,
  silenceGateDb: 45,
  gapBridgeMs: 25,
};

/** Voiced runs shorter than this many frames are treated as spurious. */
const MIN_VOICED_RUN_FRAMES = 3;
/** Absolute floor below which nothing is considered voiced. */
const ABSOLUTE_SILENCE_DBFS = -75;

export type ProgressFn = (stage: AnalysisStage, fraction: number) => void;

/** Clamp/sanitise params so a bad UI value can never crash the worker. */
export function sanitizeParams(p: AnalysisParams, sampleRate: number): AnalysisParams {
  const nyq = sampleRate / 2;
  const minFreqHz = clamp(p.minFreqHz, 40, 1000);
  const maxFreqHz = clamp(p.maxFreqHz, minFreqHz * 1.5, Math.min(2000, nyq * 0.9));
  return {
    minFreqHz,
    maxFreqHz,
    confidenceThreshold: clamp(p.confidenceThreshold, 0.01, 0.9),
    hopSize: Math.round(clamp(p.hopSize, 16, 2048)),
    minNoteDurationMs: clamp(p.minNoteDurationMs, 0, 2000),
    medianFilterWindow: Math.max(1, Math.round(p.medianFilterWindow) | 1),
    silenceGateDb: clamp(p.silenceGateDb, 10, 90),
    gapBridgeMs: clamp(p.gapBridgeMs, 0, 500),
  };
}

/** Band-limit, then run YIN frame by frame. Frames are centred at i·hop. */
export function trackPitch(
  pcm: Float32Array,
  sampleRate: number,
  params: AnalysisParams,
  onProgress?: ProgressFn,
): PitchTrack {
  onProgress?.('filtering', 0);
  const filtered = vocalBandpass(pcm, sampleRate, params.minFreqHz, params.maxFreqHz);
  onProgress?.('filtering', 1);

  const yin = new YinDetector({
    sampleRate,
    minFreqHz: params.minFreqHz,
    maxFreqHz: params.maxFreqHz,
    threshold: params.confidenceThreshold,
  });

  const hop = params.hopSize;
  const frameLen = yin.frameLength;
  const half = frameLen >> 1;
  const total = filtered.length;
  const count = Math.max(1, Math.ceil(total / hop));

  const time = new Float32Array(count);
  const freq = new Float32Array(count);
  const midi = new Float32Array(count).fill(NaN);
  const confidence = new Float32Array(count);
  const rmsDb = new Float32Array(count);
  const edge = new Float32Array(frameLen);
  const reportEvery = Math.max(1, Math.floor(count / 200));

  for (let i = 0; i < count; i++) {
    const start = i * hop - half;
    let src: Float32Array;
    let offset: number;
    if (start >= 0 && start + frameLen <= total) {
      src = filtered;
      offset = start;
    } else {
      edge.fill(0);
      const from = Math.max(0, start);
      const to = Math.min(total, start + frameLen);
      if (to > from) edge.set(filtered.subarray(from, to), from - start);
      src = edge;
      offset = 0;
    }

    let energy = 0;
    for (let j = 0; j < frameLen; j++) {
      const v = src[offset + j];
      energy += v * v;
    }
    rmsDb[i] = 10 * Math.log10(energy / frameLen + 1e-12);
    time[i] = (i * hop) / sampleRate;

    const est = yin.detect(src, offset);
    confidence[i] = 1 - est.aperiodicity;
    if (est.voiced && est.freq > 0) {
      freq[i] = est.freq;
      midi[i] = hzToMidi(est.freq);
    }

    if (onProgress && i % reportEvery === 0) onProgress('tracking', i / count);
  }
  onProgress?.('tracking', 1);

  // Relative silence gate: anything far below the loudest frame is unvoiced.
  let maxDb = -Infinity;
  for (let i = 0; i < count; i++) if (rmsDb[i] > maxDb) maxDb = rmsDb[i];
  const gate = Math.max(ABSOLUTE_SILENCE_DBFS, maxDb - params.silenceGateDb);
  for (let i = 0; i < count; i++) {
    if (rmsDb[i] < gate) {
      midi[i] = NaN;
      confidence[i] = 0;
    }
  }

  // De-jitter, drop blips, then keep freq consistent with the smoothed MIDI curve.
  const smoothed = medianFilterVoiced(midi, params.medianFilterWindow);
  trimEdgeJumps(smoothed);
  removeShortRuns(smoothed, MIN_VOICED_RUN_FRAMES);
  for (let i = 0; i < count; i++) {
    const m = smoothed[i];
    freq[i] = Number.isFinite(m) ? midiToHz(m) : 0;
  }

  return {
    sampleRate,
    hopSize: hop,
    hopSeconds: hop / sampleRate,
    length: count,
    time,
    freq,
    midi: smoothed,
    confidence,
    rmsDb,
  };
}

export function summarize(track: PitchTrack, notes: NoteBlock[], processingMs: number): AnalysisSummary {
  const voiced: number[] = [];
  for (let i = 0; i < track.length; i++) if (Number.isFinite(track.midi[i])) voiced.push(track.midi[i]);
  voiced.sort((a, b) => a - b);
  const pct = (p: number) => (voiced.length ? voiced[Math.min(voiced.length - 1, Math.floor(p * voiced.length))] : null);

  let lowest: number | null = null;
  let highest: number | null = null;
  let centsWeighted = 0;
  let durTotal = 0;
  for (const n of notes) {
    lowest = lowest === null ? n.midiNote : Math.min(lowest, n.midiNote);
    highest = highest === null ? n.midiNote : Math.max(highest, n.midiNote);
    const d = n.endTime - n.startTime;
    centsWeighted += Math.abs(n.avgCentsOffset) * d;
    durTotal += d;
  }

  return {
    voicedRatio: track.length ? voiced.length / track.length : 0,
    noteCount: notes.length,
    lowestMidi: lowest,
    highestMidi: highest,
    p5Midi: pct(0.05),
    p95Midi: pct(0.95),
    medianMidi: pct(0.5),
    meanAbsCents: durTotal > 0 ? centsWeighted / durTotal : null,
    processingMs,
  };
}

/** Full pipeline: bandpass → YIN → gate → median → segmentation → summary. Pure and synchronous. */
export function analyzePitch(
  pcm: Float32Array,
  sampleRate: number,
  rawParams: AnalysisParams,
  onProgress?: ProgressFn,
): AnalysisResult {
  const t0 = now();
  const params = sanitizeParams(rawParams, sampleRate);
  const track = trackPitch(pcm, sampleRate, params, onProgress);
  onProgress?.('segmenting', 0);
  const notes = segmentNotes(track, params);
  onProgress?.('segmenting', 1);
  return { params, track, notes, summary: summarize(track, notes, now() - t0) };
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
