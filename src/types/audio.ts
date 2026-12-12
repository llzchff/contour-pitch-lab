/**
 * Core domain types shared by the UI thread and the analysis worker.
 * Everything here is plain data (structured-clone / transfer friendly).
 */

/** User-tunable analysis parameters. */
export interface AnalysisParams {
  /** Bandpass low cutoff (Hz). Also the lowest F0 YIN will search for. */
  minFreqHz: number;
  /** Bandpass high cutoff (Hz). Also the highest F0 YIN will search for. */
  maxFreqHz: number;
  /** YIN absolute threshold on the cumulative mean normalized difference (lower = stricter). */
  confidenceThreshold: number;
  /** Analysis hop in samples at the analysis sample rate. */
  hopSize: number;
  /** Notes shorter than this are merged into a neighbour or dropped. */
  minNoteDurationMs: number;
  /** Median filter length in frames (odd). 1 disables smoothing. */
  medianFilterWindow: number;
  /** Frames quieter than (loudest frame − this many dB) are treated as unvoiced. */
  silenceGateDb: number;
  /** Unvoiced gaps up to this length inside a phrase are bridged. */
  gapBridgeMs: number;
}

/** One continuous pitch estimate. */
export interface PitchFrame {
  /** Seconds from file start (centre of the analysis window). */
  time: number;
  /** Fundamental frequency in Hz; 0 when unvoiced. */
  freq: number;
  /** Fractional MIDI note number (69 = A4); NaN when unvoiced. */
  midiFloat: number;
  /** 0..1 — 1 minus YIN aperiodicity at the chosen lag. */
  confidence: number;
}

/**
 * Columnar pitch track. Typed arrays are transferable (zero-copy from the
 * worker) and cheap to iterate when drawing thousands of frames on a canvas.
 * Use `getFrame(track, i)` from `dsp/pitchTrack` for a `PitchFrame` view.
 */
export interface PitchTrack {
  sampleRate: number;
  hopSize: number;
  /** Hop in seconds. */
  hopSeconds: number;
  length: number;
  time: Float32Array;
  freq: Float32Array;
  midi: Float32Array;
  confidence: Float32Array;
  /** Frame RMS in dBFS (pre-gate), useful for later loudness overlays. */
  rmsDb: Float32Array;
}

/** A quantized semitone note block. */
export interface NoteBlock {
  id: string;
  startTime: number;
  endTime: number;
  /** Integer MIDI note (rounded mean pitch of the segment). */
  midiNote: number;
  /** Scientific pitch notation, e.g. "C#4". */
  noteName: string;
  /** Mean deviation of the sung pitch from `midiNote`, in cents (−50..+50 typical). */
  avgCentsOffset: number;
  /** Inclusive frame index range into the PitchTrack. */
  frameStart: number;
  frameEnd: number;
  /** Mean YIN confidence of the segment's frames. */
  meanConfidence: number;
}

export interface AnalysisSummary {
  voicedRatio: number;
  noteCount: number;
  /** Lowest / highest quantized note, null if nothing voiced. */
  lowestMidi: number | null;
  highestMidi: number | null;
  /** 5th–95th percentile of continuous pitch — a robust "comfortable range". */
  p5Midi: number | null;
  p95Midi: number | null;
  medianMidi: number | null;
  /** Mean absolute cents offset across notes, duration weighted. */
  meanAbsCents: number | null;
  processingMs: number;
}

export interface AnalysisResult {
  params: AnalysisParams;
  track: PitchTrack;
  notes: NoteBlock[];
  summary: AnalysisSummary;
}

/** Min/max amplitude pairs per bucket, interleaved: [min0, max0, min1, max1, …]. */
export interface PeakLevel {
  samplesPerBucket: number;
  bucketCount: number;
  data: Float32Array;
}

/** Multi-resolution peak pyramid (finest first) for zoomable waveform drawing. */
export interface PeakPyramid {
  sampleRate: number;
  levels: PeakLevel[];
}

export interface LoadedAudio {
  fileName: string;
  fileSizeBytes: number;
  /** The file's own sample rate (from its header when readable, else the decoded rate). */
  sourceSampleRate: number;
  /** Whether sourceSampleRate was read from the file header. */
  sourceRateKnown: boolean;
  /** Rate the browser decoded to (the AudioContext rate, used for playback). */
  decodedSampleRate: number;
  sourceChannels: number;
  duration: number;
  /** Mono PCM at the analysis sample rate. */
  pcm: Float32Array;
  analysisSampleRate: number;
  peaks: PeakPyramid;
  /** Identity hash of the source file (see lib/fingerprint), for matching saved projects. */
  fingerprint: string | null;
}

export type AnalysisStage = 'decoding' | 'resampling' | 'filtering' | 'tracking' | 'segmenting';

export interface AnalysisProgress {
  stage: AnalysisStage;
  /** 0..1 across the whole pipeline. */
  progress: number;
}
