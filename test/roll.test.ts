import { describe, expect, it } from 'vitest';
import { advance, normalizeLoop, startPosition } from '../src/audio/playback/loopMath';
import { estimateKey, solfegeName } from '../src/dsp/key';
import { formatRulerTime, keyAt, noteAt, rulerSteps, visibleNoteRange, whiteKeyExtent } from '../src/roll/geometry';
import { MAX_PX_PER_SECOND, ViewportController } from '../src/roll/viewport';
import type { NoteBlock } from '../src/types/audio';

const note = (midiNote: number, startTime: number, endTime: number): NoteBlock => ({
  id: `n${startTime}`,
  startTime,
  endTime,
  midiNote,
  noteName: '',
  avgCentsOffset: 0,
  frameStart: 0,
  frameEnd: 0,
  meanConfidence: 1,
});

describe('loop math', () => {
  const loop = { start: 2, end: 3 };
  it('wraps inside the loop like AudioBufferSourceNode', () => {
    expect(advance(2.5, 0.25, 10, loop)).toBeCloseTo(2.75);
    expect(advance(2.5, 0.75, 10, loop)).toBeCloseTo(2.25);
    expect(advance(2.5, 2.75, 10, loop)).toBeCloseTo(2.25);
    expect(advance(5, 1, 10, null)).toBe(6);
    expect(advance(9.5, 2, 10, null)).toBe(10);
  });
  it('confines playback start to the loop', () => {
    expect(startPosition(1, 10, loop)).toBe(2);
    expect(startPosition(2.4, 10, loop)).toBe(2.4);
    expect(startPosition(3, 10, loop)).toBe(2);
    expect(startPosition(10, 10, null)).toBe(0);
  });
  it('normalizes regions', () => {
    expect(normalizeLoop(5, 3, 10)).toEqual({ start: 3, end: 5 });
    expect(normalizeLoop(3, 3.01, 10)).toBeNull();
    expect(normalizeLoop(-1, 12, 10)).toEqual({ start: 0, end: 10 });
  });
});

describe('viewport', () => {
  const make = () => {
    const v = new ViewportController();
    v.setSize(1000, 400);
    v.setDuration(120);
    v.setTimeWindow(10, 20, false);
    v.setPitchWindow(50, 74, false);
    return v;
  };

  it('keeps the zoom anchor fixed through the whole animation', () => {
    const v = make();
    const anchorX = 250;
    const before = v.xToTime(anchorX);
    v.zoomTime(2, anchorX);
    let t = 1000;
    for (let i = 0; i < 40; i++) {
      v.step((t += 16));
      expect(v.xToTime(anchorX)).toBeCloseTo(before, 6);
    }
    expect(v.current.t1 - v.current.t0).toBeCloseTo(5, 3);
  });

  it('zooms pitch around the cursor and clamps to the keyboard range', () => {
    const v = make();
    const m = v.yToMidi(100);
    v.zoomPitch(1.5, 100);
    v.step(1000);
    for (let i = 0; i < 60; i++) v.step(1016 + i * 16);
    expect(v.yToMidi(100)).toBeCloseTo(m, 4);
    v.zoomPitch(0.001, 200);
    for (let i = 0; i < 80; i++) v.step(3000 + i * 16);
    expect(v.current.lo).toBeGreaterThanOrEqual(20.5);
    expect(v.current.hi).toBeLessThanOrEqual(108.5);
    expect(v.pxPerSemitone).toBeGreaterThanOrEqual(4.99);
  });

  it('limits time zoom and keeps the window inside the file', () => {
    const v = make();
    v.zoomTime(1e6, 0);
    v.setTimeWindow(v.target.t0, v.target.t1, false);
    expect(v.pxPerSecond).toBeLessThanOrEqual(MAX_PX_PER_SECOND + 1e-6);
    v.panPixels(1e7, 0);
    expect(v.current.t0).toBe(0);
    v.panPixels(-1e9, 0);
    expect(v.current.t1).toBeCloseTo(120, 6);
    v.zoomTime(1e-6);
    v.setTimeWindow(v.target.t0, v.target.t1, false);
    expect(v.current.t0).toBe(0);
    expect(v.current.t1).toBeCloseTo(120, 6);
  });

  it('drag-panning moves content with the pointer and keeps the zoom level', () => {
    const v = make();
    const t = v.xToTime(500);
    const pps = v.pxPerSecond;
    v.panPixels(100, 0);
    expect(v.xToTime(600)).toBeCloseTo(t, 6);
    expect(v.pxPerSecond).toBeCloseTo(pps, 6);
  });

  it('resizing preserves zoom level rather than stretching', () => {
    const v = make();
    const pps = v.pxPerSecond;
    const ppst = v.pxPerSemitone;
    v.setSize(1500, 600);
    expect(v.pxPerSecond).toBeCloseTo(pps, 6);
    expect(v.pxPerSemitone).toBeCloseTo(ppst, 6);
  });
});

describe('keyboard geometry', () => {
  it('splits each octave into 7 equal white keys and row-aligned black keys', () => {
    const [b, t] = whiteKeyExtent(60);
    expect(b).toBeCloseTo(59.5);
    expect(t - b).toBeCloseTo(12 / 7);
    expect(whiteKeyExtent(71)[1]).toBeCloseTo(71.5);
    expect(keyAt(61, 0.3)).toBe(61); // C#4 on the black key
    expect(keyAt(61, 0.9)).toBe(60); // right of the black key → C4 (white span covers 59.5..61.21)
    expect(keyAt(61.4, 0.9)).toBe(62); // upper half → D4
    expect(keyAt(64.9, 0.1)).toBe(65); // E/F boundary at 64.5 (no black key)
    expect(keyAt(48, 0.5)).toBe(48);
  });
});

describe('note lookup', () => {
  const notes = [note(60, 0, 1), note(62, 1, 2), note(64, 2.5, 3), note(65, 4, 5)];
  it('finds the visible range by binary search', () => {
    expect(visibleNoteRange(notes, 1.5, 2.6)).toEqual([1, 3]);
    expect(visibleNoteRange(notes, 3.2, 3.8)).toEqual([3, 3]);
    expect(visibleNoteRange(notes, -1, 10)).toEqual([0, 4]);
  });
  it('hit-tests note blocks', () => {
    expect(noteAt(notes, 2.7, 64.3)?.midiNote).toBe(64);
    expect(noteAt(notes, 2.7, 65)).toBeNull();
  });
});

describe('ruler', () => {
  it('picks readable steps and formats labels', () => {
    expect(rulerSteps(100).major).toBe(1);
    expect(rulerSteps(10).major).toBe(10);
    expect(rulerSteps(1000).major).toBe(0.1);
    expect(formatRulerTime(65.5, 0.5)).toBe('1:05.5');
    expect(formatRulerTime(125, 5)).toBe('2:05');
    expect(formatRulerTime(1.75, 0.25)).toBe('0:01.75');
    expect(formatRulerTime(2.2, 0.2)).toBe('0:02.2');
  });
});

describe('key & solfège', () => {
  it('detects a major key and maps movable do', () => {
    // G major scale, tonic-heavy
    const scale = [67, 69, 71, 72, 74, 76, 78, 79, 67, 74, 71, 67];
    const k = estimateKey(scale.map((m, i) => note(m, i, i + (m % 12 === 7 ? 1.5 : 0.6))))!;
    expect(k.mode).toBe('major');
    expect(k.tonic).toBe(7);
    expect(k.doPc).toBe(7);
    expect(solfegeName(67, k.doPc)).toBe('Do');
    expect(solfegeName(74, k.doPc)).toBe('Sol');
    expect(solfegeName(78, k.doPc)).toBe('Ti');
  });
  it('uses la-based minor', () => {
    const aMinor = [57, 59, 60, 62, 64, 65, 67, 69, 57, 64, 60, 57, 56];
    const k = estimateKey(aMinor.map((m, i) => note(m, i, i + (m % 12 === 9 ? 1.6 : 0.6))))!;
    expect(k.mode).toBe('minor');
    expect(k.tonic).toBe(9);
    expect(solfegeName(57, k.doPc)).toBe('La');
    expect(solfegeName(60, k.doPc)).toBe('Do');
  });
});
