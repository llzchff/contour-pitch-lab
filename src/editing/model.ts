import { estimateKey, type KeyEstimate } from '../dsp/key';
import { midiToNoteName } from '../dsp/pitch';
import type { NoteBlock, PitchTrack } from '../types/audio';
import { correctedMidi, type Doc } from './document';

/**
 * What the UI draws: the edited notes and corrected contour, shifted by the
 * transposition. Built once per (doc, transpose) and shared by the roll,
 * minimap, summary and inspector.
 */
export interface DisplayModel {
  doc: Doc;
  transpose: number;
  track: PitchTrack;
  /** Edited notes at displayed (transposed) pitch. Ids match doc.notes. */
  notes: NoteBlock[];
  /** Corrected contour at displayed pitch (NaN = unvoiced / deleted). */
  midi: Float32Array;
  key: KeyEstimate | null;
}

const cache = new WeakMap<Doc, Map<number, DisplayModel>>();

export function buildDisplayModel(doc: Doc, transpose: number): DisplayModel {
  let byT = cache.get(doc);
  const hit = byT?.get(transpose);
  if (hit) return hit;
  const base = correctedMidi(doc);
  const midi = transpose ? base.map((m) => m + transpose) : base;
  const notes: NoteBlock[] = doc.notes.map(({ shifts: _s, ...n }) =>
    transpose ? { ...n, midiNote: n.midiNote + transpose, noteName: midiToNoteName(n.midiNote + transpose) } : n,
  );
  const model: DisplayModel = { doc, transpose, track: doc.result.track, notes, midi, key: estimateKey(notes) };
  if (!byT) cache.set(doc, (byT = new Map()));
  byT.set(transpose, model);
  return model;
}

// ── diagnostics ────────────────────────────────────────────────────────────

/** Notes shorter than this are treated as micro-glitches for range statistics. */
export const MICRO_NOTE_MS = 80;

export interface Diagnostics {
  validCount: number;
  /** Notes ignored as micro-glitches (< MICRO_NOTE_MS). */
  microCount: number;
  lowest: number | null;
  highest: number | null;
  span: number | null;
  /** Duration-weighted median of sung pitch (fractional MIDI). */
  median: number | null;
  /** Tessitura: duration-weighted 10th–90th percentile of note pitch. */
  tessituraLo: number | null;
  tessituraHi: number | null;
  sungSeconds: number;
  /** Duration-weighted mean |cents| from the target note. */
  meanAbsCents: number | null;
  /** Every block above the ceiling (what is highlighted crimson). */
  aboveCount: number;
  aboveSeconds: number;
  /** …of which are micro-glitches. */
  aboveMicro: number;
  peakAbove: number | null;
  /** ceiling − highest (≥0 = headroom, <0 = semitones over). */
  headroom: number | null;
}

function weightedQuantile(pairs: [number, number][], q: number): number | null {
  if (!pairs.length) return null;
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((s, p) => s + p[1], 0);
  let acc = 0;
  for (const [v, w] of sorted) {
    acc += w;
    if (acc >= q * total) return v;
  }
  return sorted[sorted.length - 1][0];
}

export function computeDiagnostics(notes: NoteBlock[], ceiling: number, microMs = MICRO_NOTE_MS): Diagnostics {
  const valid = notes.filter((n) => (n.endTime - n.startTime) * 1000 >= microMs);
  let lowest: number | null = null;
  let highest: number | null = null;
  let sung = 0;
  let cents = 0;
  const pitch: [number, number][] = [];
  const note: [number, number][] = [];
  for (const n of valid) {
    const d = n.endTime - n.startTime;
    lowest = lowest === null ? n.midiNote : Math.min(lowest, n.midiNote);
    highest = highest === null ? n.midiNote : Math.max(highest, n.midiNote);
    sung += d;
    cents += Math.abs(n.avgCentsOffset) * d;
    pitch.push([n.midiNote + n.avgCentsOffset / 100, d]);
    note.push([n.midiNote, d]);
  }

  let aboveCount = 0;
  let aboveSeconds = 0;
  let aboveMicro = 0;
  let peakAbove: number | null = null;
  for (const n of notes) {
    if (n.midiNote <= ceiling) continue;
    aboveCount++;
    const d = n.endTime - n.startTime;
    aboveSeconds += d;
    if (d * 1000 < microMs) aboveMicro++;
    peakAbove = peakAbove === null ? n.midiNote : Math.max(peakAbove, n.midiNote);
  }

  return {
    validCount: valid.length,
    microCount: notes.length - valid.length,
    lowest,
    highest,
    span: lowest !== null && highest !== null ? highest - lowest : null,
    median: weightedQuantile(pitch, 0.5),
    tessituraLo: weightedQuantile(note, 0.1),
    tessituraHi: weightedQuantile(note, 0.9),
    sungSeconds: sung,
    meanAbsCents: sung > 0 ? cents / sung : null,
    aboveCount,
    aboveSeconds,
    aboveMicro,
    peakAbove,
    headroom: highest !== null ? ceiling - highest : null,
  };
}

export const TRANSPOSE_MIN = -6;
export const TRANSPOSE_MAX = 6;

/**
 * Highest transposition in [-6, +6] that keeps every (non-micro) note at or
 * below the ceiling, given the *untransposed* notes. Null if nothing fits.
 */
export function bestTransposeForCeiling(untransposed: NoteBlock[], ceiling: number, microMs = MICRO_NOTE_MS): number | null {
  const highest = computeDiagnostics(untransposed, ceiling, microMs).highest;
  if (highest === null) return null;
  const t = ceiling - highest;
  if (t < TRANSPOSE_MIN) return null;
  return Math.min(TRANSPOSE_MAX, t);
}
