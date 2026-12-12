import { midiToNoteName } from '../dsp/pitch';
import type { AnalysisResult, NoteBlock } from '../types/audio';

/**
 * Editable annotation document.
 *
 * A Doc pairs an immutable AnalysisResult (contour + detected notes) with the
 * user's corrected note list. Docs are immutable values, so undo/redo is just
 * a stack of Doc references, and an undo can even cross a re-analysis.
 *
 * Correction semantics:
 *  • Octave shift (±12) fixes a *measurement* error: the block and the
 *    contour frames under it move together.
 *  • Semitone nudge (±1) re-labels the *intended* note: the block moves, the
 *    sung contour stays, and the cents offset is re-expressed relative to the
 *    new target (sung 61.4 nudged to D4 reads as −60¢).
 *  • Delete removes a false positive and hides its contour frames.
 *  • Merge joins consecutive blocks; the new target is re-measured from the
 *    (octave-corrected) contour.
 */

/** Inclusive frame range with an octave correction (multiple of 12). */
export interface FrameShift {
  a: number;
  b: number;
  shift: number;
}

export interface EditNote extends NoteBlock {
  /** Octave corrections applied to this note's contour frames. */
  shifts: FrameShift[];
}

export interface Doc {
  result: AnalysisResult;
  notes: EditNote[];
  /** Inclusive frame ranges hidden from the contour (deleted notes). */
  hidden: [number, number][];
  /** Name of the change that produced this doc (for undo tooltips). */
  label: string;
}

export const MIDI_FLOOR = 21;
export const MIDI_CEIL = 108;

let seq = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function docFromResult(result: AnalysisResult, label = 'Analysis'): Doc {
  return {
    result,
    notes: result.notes.map((n) => ({ ...n, shifts: [{ a: n.frameStart, b: n.frameEnd, shift: 0 }] })),
    hidden: [],
    label,
  };
}

// ── corrected contour ──────────────────────────────────────────────────────

const correctedCache = new WeakMap<Doc, Float32Array>();

/** Contour with octave corrections applied and deleted ranges blanked (NaN). Memoised per doc. */
export function correctedMidi(doc: Doc): Float32Array {
  const cached = correctedCache.get(doc);
  if (cached) return cached;
  const src = doc.result.track.midi;
  const out = new Float32Array(src);
  const last = out.length - 1;
  for (const [a, b] of doc.hidden) out.fill(NaN, Math.max(0, a), Math.min(last, b) + 1);
  for (const n of doc.notes) {
    for (const s of n.shifts) {
      if (!s.shift) continue;
      for (let i = Math.max(0, s.a); i <= Math.min(last, s.b); i++) out[i] += s.shift;
    }
  }
  correctedCache.set(doc, out);
  return out;
}

// ── helpers ───────────────────────────────────────────────────────────────

function withNotes(doc: Doc, notes: EditNote[], label: string, hidden = doc.hidden): Doc {
  return { result: doc.result, notes, hidden, label };
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function relabel(n: EditNote, midiNote: number): EditNote {
  return { ...n, midiNote, noteName: midiToNoteName(midiNote) };
}

// ── operations (pure) ──────────────────────────────────────────────────────

export type EditKind = 'octaveUp' | 'octaveDown' | 'up' | 'down' | 'delete' | 'merge';

/** ±12: moves block *and* its contour (fixes a tracker octave error). */
export function shiftOctave(doc: Doc, ids: ReadonlySet<string>, dir: 1 | -1): Doc | null {
  const k = 12 * dir;
  let changed = 0;
  const notes = doc.notes.map((n) => {
    if (!ids.has(n.id)) return n;
    const target = n.midiNote + k;
    if (target < MIDI_FLOOR || target > MIDI_CEIL) return n;
    changed++;
    return { ...relabel(n, target), shifts: n.shifts.map((s) => ({ ...s, shift: s.shift + k })) };
  });
  return changed ? withNotes(doc, notes, `Octave ${dir > 0 ? '+12' : '−12'} (${plural(changed, 'note')})`) : null;
}

/** ±1: re-labels the intended note; the sung contour stays where it was. */
export function nudge(doc: Doc, ids: ReadonlySet<string>, k: 1 | -1): Doc | null {
  let changed = 0;
  const notes = doc.notes.map((n) => {
    if (!ids.has(n.id)) return n;
    const target = n.midiNote + k;
    if (target < MIDI_FLOOR || target > MIDI_CEIL) return n;
    changed++;
    return { ...relabel(n, target), avgCentsOffset: Math.round((n.avgCentsOffset - 100 * k) * 10) / 10 };
  });
  return changed ? withNotes(doc, notes, `Nudge ${k > 0 ? '+1' : '−1'} (${plural(changed, 'note')})`) : null;
}

/** Deletes notes and hides the contour under them. */
export function removeNotes(doc: Doc, ids: ReadonlySet<string>): Doc | null {
  const gone = doc.notes.filter((n) => ids.has(n.id));
  if (!gone.length) return null;
  return withNotes(
    doc,
    doc.notes.filter((n) => !ids.has(n.id)),
    `Delete (${plural(gone.length, 'note')})`,
    [...doc.hidden, ...gone.map((n) => [n.frameStart, n.frameEnd] as [number, number])],
  );
}

/** Index runs of selected notes that are consecutive in the note list. */
export function mergeableRuns(doc: Doc, ids: ReadonlySet<string>): number[][] {
  const runs: number[][] = [];
  let cur: number[] = [];
  doc.notes.forEach((n, i) => {
    if (ids.has(n.id)) cur.push(i);
    else {
      if (cur.length > 1) runs.push(cur);
      cur = [];
    }
  });
  if (cur.length > 1) runs.push(cur);
  return runs;
}

/** Joins each run of ≥2 consecutive selected notes into one block. */
export function mergeNotes(doc: Doc, ids: ReadonlySet<string>): { doc: Doc; mergedIds: string[] } | null {
  const runs = mergeableRuns(doc, ids);
  if (!runs.length) return null;
  const { midi, confidence, length } = doc.result.track;
  const hidden = doc.hidden;
  const isHidden = (i: number) => hidden.some(([a, b]) => i >= a && i <= b);

  const replace = new Map<number, EditNote>();
  const drop = new Set<number>();
  for (const run of runs) {
    const parts = run.map((i) => doc.notes[i]);
    const first = parts[0];
    const last = parts[parts.length - 1];

    // Carry octave corrections across, letting gap frames inherit the left note's shift.
    const shifts: FrameShift[] = [];
    parts.forEach((p, k) => {
      shifts.push(...p.shifts);
      const next = parts[k + 1];
      if (next && next.frameStart - p.frameEnd > 1) {
        const lastShift = p.shifts[p.shifts.length - 1]?.shift ?? 0;
        shifts.push({ a: p.frameEnd + 1, b: next.frameStart - 1, shift: lastShift });
      }
    });
    const compact: FrameShift[] = [];
    for (const s of shifts.sort((x, y) => x.a - y.a)) {
      const prev = compact[compact.length - 1];
      if (prev && prev.shift === s.shift && s.a <= prev.b + 1) prev.b = Math.max(prev.b, s.b);
      else compact.push({ ...s });
    }

    // Re-measure the sung pitch over the merged span from the corrected contour.
    let sum = 0;
    let count = 0;
    let conf = 0;
    for (const s of compact) {
      for (let i = Math.max(0, s.a); i <= Math.min(length - 1, s.b); i++) {
        const m = midi[i];
        if (!Number.isFinite(m) || isHidden(i)) continue;
        sum += m + s.shift;
        conf += confidence[i];
        count++;
      }
    }
    let mean: number;
    if (count) mean = sum / count;
    else {
      const dur = parts.reduce((a, p) => a + (p.endTime - p.startTime), 0) || 1;
      mean = parts.reduce((a, p) => a + (p.midiNote + p.avgCentsOffset / 100) * (p.endTime - p.startTime), 0) / dur;
    }
    const midiNote = Math.min(MIDI_CEIL, Math.max(MIDI_FLOOR, Math.round(mean)));
    replace.set(run[0], {
      id: newId('m'),
      startTime: first.startTime,
      endTime: last.endTime,
      midiNote,
      noteName: midiToNoteName(midiNote),
      avgCentsOffset: Math.round((mean - midiNote) * 1000) / 10,
      frameStart: first.frameStart,
      frameEnd: last.frameEnd,
      meanConfidence: count ? conf / count : first.meanConfidence,
      shifts: compact,
    });
    run.slice(1).forEach((i) => drop.add(i));
  }

  const notes: EditNote[] = [];
  doc.notes.forEach((n, i) => {
    if (drop.has(i)) return;
    notes.push(replace.get(i) ?? n);
  });
  const mergedIds = [...replace.values()].map((n) => n.id);
  const joined = runs.reduce((a, r) => a + r.length, 0);
  return { doc: withNotes(doc, notes, `Merge (${plural(joined, 'note')} → ${runs.length})`), mergedIds };
}

/** Dispatch helper used by the UI. Returns null when the edit wouldn't change anything. */
export function applyEdit(doc: Doc, kind: EditKind, ids: ReadonlySet<string>): { doc: Doc; selection: string[] } | null {
  switch (kind) {
    case 'octaveUp':
    case 'octaveDown': {
      const d = shiftOctave(doc, ids, kind === 'octaveUp' ? 1 : -1);
      return d && { doc: d, selection: [...ids] };
    }
    case 'up':
    case 'down': {
      const d = nudge(doc, ids, kind === 'up' ? 1 : -1);
      return d && { doc: d, selection: [...ids] };
    }
    case 'delete': {
      const d = removeNotes(doc, ids);
      return d && { doc: d, selection: [] };
    }
    case 'merge': {
      const r = mergeNotes(doc, ids);
      if (!r) return null;
      const keep = [...ids].filter((id) => r.doc.notes.some((n) => n.id === id));
      return { doc: r.doc, selection: [...keep, ...r.mergedIds] };
    }
  }
}

/** True when `doc` is exactly what its analysis produced: no note has been edited, merged or removed. */
export function isPristine(doc: Doc): boolean {
  const src = doc.result.notes;
  if (doc.hidden.length || doc.notes.length !== src.length) return false;
  return doc.notes.every((n, i) => n.id === src[i].id && n.midiNote === src[i].midiNote && n.shifts.every((s) => s.shift === 0));
}
