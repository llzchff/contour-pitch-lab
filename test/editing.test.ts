import { describe, expect, it } from 'vitest';
import { analyzePitch, DEFAULT_PARAMS } from '../src/dsp/analyze';
import { applyEdit, correctedMidi, docFromResult, mergeableRuns, mergeNotes, removeNotes, shiftOctave } from '../src/editing/document';
import { bestTransposeForCeiling, buildDisplayModel, computeDiagnostics } from '../src/editing/model';
import type { NoteBlock } from '../src/types/audio';
import { SR, voice } from './synth';

const melody = [57, 60, 64, 67, 72];
const res = analyzePitch(
  voice(melody.flatMap((m) => [{ midi: m, seconds: 0.4 }, { midi: null, seconds: 0.12 }])),
  SR,
  DEFAULT_PARAMS,
);
const ids = (...i: number[]) => new Set(i.map((k) => res.notes[k].id));

describe('edit operations', () => {
  it('octave shift moves the block and its contour together', () => {
    const doc = docFromResult(res);
    const d2 = shiftOctave(doc, ids(1), 1)!;
    expect(d2.notes[1].midiNote).toBe(72);
    expect(d2.notes[1].noteName).toBe('C5');
    expect(d2.notes[1].avgCentsOffset).toBe(res.notes[1].avgCentsOffset);
    const before = correctedMidi(doc);
    const after = correctedMidi(d2);
    const { frameStart, frameEnd } = res.notes[1];
    const mid = (frameStart + frameEnd) >> 1;
    expect(after[mid] - before[mid]).toBeCloseTo(12, 5);
    const other = res.notes[3].frameStart + 5;
    expect(after[other]).toBe(before[other]);
    // original doc untouched (immutability → cheap undo)
    expect(doc.notes[1].midiNote).toBe(60);
  });

  it('semitone nudge re-labels the target and re-expresses cents', () => {
    const doc = docFromResult(res);
    const r = applyEdit(doc, 'up', ids(2))!;
    expect(r.doc.notes[2].midiNote).toBe(65);
    expect(r.doc.notes[2].avgCentsOffset).toBeCloseTo(res.notes[2].avgCentsOffset - 100, 5);
    expect(correctedMidi(r.doc)[res.notes[2].frameStart + 5]).toBe(correctedMidi(doc)[res.notes[2].frameStart + 5]);
  });

  it('delete removes notes and hides their contour', () => {
    const doc = docFromResult(res);
    const d2 = removeNotes(doc, ids(0, 4))!;
    expect(d2.notes.map((n) => n.midiNote)).toEqual([60, 64, 67]);
    const c = correctedMidi(d2);
    expect(Number.isNaN(c[res.notes[0].frameStart + 3])).toBe(true);
    expect(Number.isFinite(c[res.notes[1].frameStart + 3])).toBe(true);
  });

  it('merge joins consecutive blocks and re-measures the pitch', () => {
    const doc = docFromResult(res);
    expect(mergeableRuns(doc, ids(1, 3))).toEqual([]);
    expect(mergeNotes(doc, ids(1, 3))).toBeNull();
    const r = mergeNotes(doc, ids(1, 2))!;
    expect(r.doc.notes).toHaveLength(4);
    const m = r.doc.notes[1];
    expect(m.startTime).toBe(res.notes[1].startTime);
    expect(m.endTime).toBe(res.notes[2].endTime);
    expect(m.midiNote).toBe(62); // mean of C4 and E4 time-weighted
    expect(r.mergedIds).toEqual([m.id]);
  });

  it('merge keeps per-frame octave corrections', () => {
    const doc = docFromResult(res);
    const fixed = shiftOctave(doc, ids(0), 1)!; // A3 → A4
    const r = mergeNotes(fixed, new Set([fixed.notes[0].id, fixed.notes[1].id]))!;
    const c = correctedMidi(r.doc);
    expect(c[res.notes[0].frameStart + 5] - correctedMidi(doc)[res.notes[0].frameStart + 5]).toBeCloseTo(12, 5);
    expect(c[res.notes[1].frameStart + 5]).toBe(correctedMidi(doc)[res.notes[1].frameStart + 5]);
  });

  it('refuses edits that would leave the keyboard range', () => {
    const doc = docFromResult(res);
    let d = doc;
    for (let i = 0; i < 5; i++) d = shiftOctave(d, ids(4), 1) ?? d;
    expect(d.notes[4].midiNote).toBeLessThanOrEqual(108);
  });
});

const n = (midiNote: number, start: number, dur: number, cents = 0): NoteBlock => ({
  id: `${midiNote}@${start}`,
  startTime: start,
  endTime: start + dur,
  midiNote,
  noteName: '',
  avgCentsOffset: cents,
  frameStart: 0,
  frameEnd: 0,
  meanConfidence: 1,
});

describe('diagnostics', () => {
  it('ignores micro-glitches for range but still counts them above the ceiling', () => {
    const notes = [n(55, 0, 1), n(60, 1, 2, -20), n(64, 3, 1), n(79, 4, 0.05), n(70, 5, 0.5)];
    const d = computeDiagnostics(notes, 68);
    expect(d.validCount).toBe(4);
    expect(d.microCount).toBe(1);
    expect(d.lowest).toBe(55);
    expect(d.highest).toBe(70);
    expect(d.span).toBe(15);
    expect(d.sungSeconds).toBeCloseTo(4.5);
    expect(d.median).toBeCloseTo(59.8, 5); // C4 (−20¢) holds the middle of the sung time
    expect(d.tessituraLo).toBe(55);
    expect(d.tessituraHi).toBe(70); // last 10% of sung time sits on the 70
    expect(d.aboveCount).toBe(2);
    expect(d.aboveMicro).toBe(1);
    expect(d.headroom).toBe(-2);
  });

  it('suggests the highest key that keeps the take under the ceiling', () => {
    const notes = [n(60, 0, 1), n(72, 1, 1)];
    expect(bestTransposeForCeiling(notes, 68)).toBe(-4);
    expect(bestTransposeForCeiling(notes, 80)).toBe(6);
    expect(bestTransposeForCeiling(notes, 60)).toBeNull();
  });
});

describe('display model', () => {
  it('transposes notes, labels and contour together', () => {
    const doc = docFromResult(res);
    const m = buildDisplayModel(doc, 2);
    expect(m.notes.map((x) => x.noteName)).toEqual(['B3', 'D4', 'F#4', 'A4', 'D5']);
    const i = res.notes[0].frameStart + 5;
    expect(m.midi[i] - res.track.midi[i]).toBeCloseTo(2, 5);
    expect(buildDisplayModel(doc, 2)).toBe(m); // memoised
    expect(computeDiagnostics(m.notes, 68).aboveCount).toBe(2);
    expect(computeDiagnostics(buildDisplayModel(doc, -4).notes, 68).aboveCount).toBe(0);
  });
});
