import { toFrames } from '../dsp/pitchTrack';
import { computeDiagnostics, type DisplayModel } from '../editing/model';
import type { LoadedAudio } from '../types/audio';
import { downloadBlob } from './download';

/**
 * Saves a JSON snapshot via a local Blob URL: detection params, the edited
 * note list and corrected contour at sung pitch, plus the current
 * transposition and range diagnostics at that transposition.
 */
export function exportAnalysisJson(audio: LoadedAudio, model: DisplayModel, vocalCeilingMidi: number): void {
  const { doc, transpose } = model;
  const corrected = doc.result.track; // time/confidence come from the original track
  const sungMidi = transpose ? model.midi.map((m) => m - transpose) : model.midi;
  const payload = {
    format: 'contour-pitch-analysis',
    version: 2,
    source: {
      fileName: audio.fileName,
      duration: audio.duration,
      sampleRate: audio.sourceSampleRate,
      channels: audio.sourceChannels,
      analysisSampleRate: audio.analysisSampleRate,
    },
    params: doc.result.params,
    vocalCeilingMidi,
    transpose,
    diagnostics: computeDiagnostics(model.notes, vocalCeilingMidi),
    /** Edited notes at the pitch that was sung (untransposed). */
    notes: doc.notes.map(({ shifts, ...n }) => ({ ...n, octaveCorrections: shifts.filter((s) => s.shift) })),
    /** Corrected contour at sung pitch: octave fixes applied, deleted notes removed. */
    frames: toFrames({ ...corrected, midi: sungMidi, freq: sungMidi.map((m) => (Number.isFinite(m) ? 440 * 2 ** ((m - 69) / 12) : 0)) }, true).map((f) => ({
      time: round(f.time, 4),
      freq: round(f.freq, 2),
      midiFloat: round(f.midiFloat, 3),
      confidence: round(f.confidence, 3),
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
  downloadBlob(blob, `${audio.fileName.replace(/\.[^.]+$/, '')}.pitch.json`);
}

function round(v: number, d: number): number {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}
