import { isBlackKey } from '../dsp/pitch';
import type { NoteBlock } from '../types/audio';

/** Layout constants shared by the roll components. */
export const KEYBOARD_WIDTH = 66;
export const RULER_HEIGHT = 30;
/** Black keys cover this fraction of the keyboard width. */
export const BLACK_KEY_FRACTION = 0.6;

export const MIDI_MIN = 21; // A0
export const MIDI_MAX = 108; // C8

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
const WHITE_SPAN = 12 / 7;

/**
 * Realistic keyboard geometry in "MIDI space": each octave's 7 white keys
 * share its 12 semitone rows equally, while black keys sit exactly on their
 * rows (so they line up with the grid's dark lanes).
 * Returns the [bottom, top] extent of a white key in fractional MIDI units.
 */
export function whiteKeyExtent(midi: number): [number, number] {
  const c = 12 * Math.floor(midi / 12);
  const idx = WHITE_PCS.indexOf(((midi % 12) + 12) % 12);
  const bottom = c - 0.5 + idx * WHITE_SPAN;
  return [bottom, bottom + WHITE_SPAN];
}

/** Which key is under a point: fractional MIDI (vertical) and x as 0..1 of keyboard width. */
export function keyAt(midiFloat: number, xFrac: number): number {
  const row = Math.round(midiFloat);
  if (isBlackKey(row) && xFrac <= BLACK_KEY_FRACTION) return row;
  const c = 12 * Math.floor((midiFloat + 0.5) / 12);
  const idx = Math.min(6, Math.max(0, Math.floor((midiFloat + 0.5 - c) / WHITE_SPAN)));
  return c + WHITE_PCS[idx];
}

/** Index range [first, last) of notes overlapping [t0, t1]. Notes are sorted and non-overlapping. */
export function visibleNoteRange(notes: NoteBlock[], t0: number, t1: number): [number, number] {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].endTime < t0) lo = mid + 1;
    else hi = mid;
  }
  let end = lo;
  while (end < notes.length && notes[end].startTime <= t1) end++;
  return [lo, end];
}

/** Note whose block contains (time, midi), if any. */
export function noteAt(notes: NoteBlock[], time: number, midi: number): NoteBlock | null {
  const [a, b] = visibleNoteRange(notes, time, time);
  for (let i = a; i < b; i++) {
    const n = notes[i];
    if (time >= n.startTime && time <= n.endTime && Math.abs(midi - n.midiNote) <= 0.5) return n;
  }
  return null;
}

/** [major step seconds, minor subdivisions] */
const STEPS: [number, number][] = [
  [0.01, 5], [0.02, 4], [0.05, 5], [0.1, 5], [0.2, 4], [0.25, 5], [0.5, 5],
  [1, 5], [2, 4], [5, 5], [10, 5], [15, 3], [30, 6], [60, 4], [120, 4], [300, 5], [600, 5],
];

/** Major (labelled) and minor tick steps for a time ruler at `pxPerSecond`. */
export function rulerSteps(pxPerSecond: number, minLabelPx = 84): { major: number; minor: number } {
  const [major, div] = STEPS.find(([s]) => s * pxPerSecond >= minLabelPx) ?? STEPS[STEPS.length - 1];
  return { major, minor: major / div };
}

/** Ruler label with as many decimals as the step needs. */
export function formatRulerTime(t: number, step: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  let decimals = 0;
  while (decimals < 3 && Math.abs(step * 10 ** decimals - Math.round(step * 10 ** decimals)) > 1e-9) decimals++;
  const sec = s.toFixed(decimals);
  const [whole, frac] = sec.split('.');
  return `${m}:${whole.padStart(2, '0')}${frac ? '.' + frac : ''}`;
}

/** Robust vocal range from the contour: [p1, p99] of voiced MIDI values. */
export function voicedRange(midi: Float32Array): [number, number] | null {
  const v: number[] = [];
  for (let i = 0; i < midi.length; i++) if (Number.isFinite(midi[i])) v.push(midi[i]);
  if (!v.length) return null;
  v.sort((a, b) => a - b);
  const q = (p: number) => v[Math.min(v.length - 1, Math.max(0, Math.floor(p * (v.length - 1))))];
  return [q(0.01), q(0.99)];
}
