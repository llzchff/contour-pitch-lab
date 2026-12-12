import { describe, expect, it } from 'vitest';
import { analyzePitch, DEFAULT_PARAMS } from '../src/dsp/analyze';
import { applyEdit, correctedMidi, docFromResult, isPristine } from '../src/editing/document';
import { hasUnsavedWork } from '../src/state/store';
import { buildDisplayModel } from '../src/editing/model';
import { encodeMidi, encodeVlq, keySignatureSharps } from '../src/export/midi';
import { buildMidiExport, DEFAULT_MIDI_OPTIONS } from '../src/export/midiExport';
import { createProject, docFromProject, matchAudio, parseProject, ProjectError, sameParams } from '../src/export/project';
import { cyrb53 } from '../src/lib/fingerprint';
import { trimHistory } from '../src/services/editing';
import type { LoadedAudio } from '../src/types/audio';
import { SR, voice } from './synth';

// ── an independent, minimal SMF reader (test-only) ───────────────────────────

interface Parsed {
  format: number;
  tracks: number;
  division: number;
  events: { tick: number; status: number; data: number[]; meta?: number }[];
}

function readMidi(bytes: Uint8Array): Parsed {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.slice(o, o + 4));
  expect(tag(0)).toBe('MThd');
  expect(dv.getUint32(4)).toBe(6);
  const format = dv.getUint16(8);
  const tracks = dv.getUint16(10);
  const division = dv.getUint16(12);
  expect(tag(14)).toBe('MTrk');
  const len = dv.getUint32(18);
  expect(22 + len).toBe(bytes.length); // chunk length is exact, nothing trails
  let p = 22;
  const end = 22 + len;
  const vlq = () => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = bytes[p++];
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error('VLQ too long');
  };
  const events: Parsed['events'] = [];
  let tick = 0;
  while (p < end) {
    tick += vlq();
    const status = bytes[p++];
    expect(status & 0x80).toBe(0x80); // no running status
    if (status === 0xff) {
      const meta = bytes[p++];
      const n = vlq();
      events.push({ tick, status, meta, data: [...bytes.slice(p, p + n)] });
      p += n;
    } else {
      const hi = status & 0xf0;
      const n = hi === 0xc0 || hi === 0xd0 ? 1 : 2;
      events.push({ tick, status, data: [...bytes.slice(p, p + n)] });
      p += n;
    }
  }
  expect(p).toBe(end);
  return { format, tracks, division, events };
}

describe('MIDI encoder', () => {
  it('encodes variable-length quantities per the SMF spec', () => {
    expect(encodeVlq(0)).toEqual([0x00]);
    expect(encodeVlq(0x7f)).toEqual([0x7f]);
    expect(encodeVlq(0x80)).toEqual([0x81, 0x00]);
    expect(encodeVlq(0x2000)).toEqual([0xc0, 0x00]);
    expect(encodeVlq(0x3fff)).toEqual([0xff, 0x7f]);
    expect(encodeVlq(0x4000)).toEqual([0x81, 0x80, 0x00]);
    expect(encodeVlq(0x0fffffff)).toEqual([0xff, 0xff, 0xff, 0x7f]);
    expect(() => encodeVlq(0x10000000)).toThrow();
    expect(() => encodeVlq(-1)).toThrow();
  });

  it('writes a valid Type 0 file with tempo, meter, key and exact note times', () => {
    const bytes = encodeMidi({
      notes: [
        { start: 0.5, end: 1.0, midi: 60, velocity: 100 },
        { start: 1.0, end: 1.5, midi: 60, velocity: 90 }, // same key, back to back
        { start: 1.5, end: 2.25, midi: 67, velocity: 80 },
      ],
      bpm: 120,
      ppq: 480,
      trackName: 'Take 1',
      keySignature: { sharps: -3, minor: true },
      program: 53,
    });
    const m = readMidi(bytes);
    expect([m.format, m.tracks, m.division]).toEqual([0, 1, 480]);
    const meta = (t: number) => m.events.find((e) => e.meta === t)!;
    expect(String.fromCharCode(...meta(0x03).data)).toBe('Take 1');
    expect(meta(0x51).data).toEqual([0x07, 0xa1, 0x20]); // 500000 µs per quarter = 120 BPM
    expect(meta(0x58).data).toEqual([4, 2, 24, 8]);
    expect(meta(0x59).data).toEqual([0xfd, 1]); // 3 flats, minor
    expect(m.events.find((e) => (e.status & 0xf0) === 0xc0)!.data).toEqual([53]);

    const notes = m.events.filter((e) => (e.status & 0xf0) === 0x90 || (e.status & 0xf0) === 0x80);
    // 960 ticks per second at 480 PPQ / 120 BPM
    expect(notes.map((e) => [e.tick, e.status & 0xf0, e.data[0]])).toEqual([
      [480, 0x90, 60],
      [960, 0x80, 60], // the old C4 ends before the new one starts on the same tick
      [960, 0x90, 60],
      [1440, 0x80, 60],
      [1440, 0x90, 67],
      [2160, 0x80, 67],
    ]);
    const last = m.events[m.events.length - 1];
    expect([last.meta, last.tick, last.data.length]).toEqual([0x2f, 2160, 0]);
  });

  it('trims overlaps of the same key and drops broken notes', () => {
    const m = readMidi(
      encodeMidi({
        notes: [
          { start: 0, end: 1, midi: 64, velocity: 100 },
          { start: 0.5, end: 1.5, midi: 64, velocity: 100 },
          { start: 2, end: 2, midi: 70, velocity: 100 },
          { start: Number.NaN, end: 3, midi: 70, velocity: 100 },
        ],
      }),
    );
    const notes = m.events.filter((e) => (e.status & 0xe0) === 0x80).map((e) => [e.tick, e.status & 0xf0]);
    expect(notes).toEqual([
      [0, 0x90],
      [480, 0x80],
      [480, 0x90],
      [1440, 0x80],
    ]);
  });

  it('writes pitch-bend range (RPN 0) and centred bends', () => {
    const m = readMidi(encodeMidi({ notes: [{ start: 0, end: 1, midi: 60, velocity: 90 }], bends: [{ time: 0, value: 0 }, { time: 0.5, value: 4096 }], bendRange: 2 }));
    const cc = m.events.filter((e) => (e.status & 0xf0) === 0xb0).map((e) => e.data);
    expect(cc).toEqual([[0x65, 0], [0x64, 0], [0x06, 2], [0x26, 0], [0x65, 0x7f], [0x64, 0x7f]]);
    const bends = m.events.filter((e) => (e.status & 0xf0) === 0xe0).map((e) => [e.tick, e.data[0] | (e.data[1] << 7)]);
    expect(bends).toEqual([
      [0, 8192],
      [480, 8192 + 4096],
    ]);
    const firstOn = m.events.findIndex((e) => (e.status & 0xf0) === 0x90);
    const firstBend = m.events.findIndex((e) => (e.status & 0xf0) === 0xe0);
    expect(firstBend).toBeLessThan(firstOn); // bend lands before the note it shapes
  });

  it('maps keys to key signatures', () => {
    expect(keySignatureSharps(7, false)).toBe(1); // G major
    expect(keySignatureSharps(9, true)).toBe(0); // A minor
    expect(keySignatureSharps(5, false)).toBe(-1); // F major
    expect(keySignatureSharps(0, true)).toBe(-3); // C minor
  });
});

// ── fixtures for model-level exports ────────────────────────────────────────

const melody = [57, 60, 64, 67, 72];
const result = analyzePitch(
  voice(melody.flatMap((m) => [{ midi: m, seconds: 0.4 }, { midi: null, seconds: 0.12 }])),
  SR,
  DEFAULT_PARAMS,
);
const audio: LoadedAudio = {
  fileName: 'take.wav',
  fileSizeBytes: 123456,
  sourceSampleRate: 44100,
  sourceRateKnown: true,
  decodedSampleRate: 48000,
  sourceChannels: 1,
  duration: 2.6,
  pcm: new Float32Array(0),
  analysisSampleRate: SR,
  peaks: { levels: [], sampleRate: SR, length: 0 } as unknown as LoadedAudio['peaks'],
  fingerprint: 'abc-1e240',
};

describe('MIDI export of the annotation', () => {
  it('exports the edited notes, transposed or as sung', () => {
    const doc = applyEdit(docFromResult(result), 'octaveUp', new Set([result.notes[0].id]))!.doc;
    const model = buildDisplayModel(doc, 2);
    const shown = readMidi(buildMidiExport(model, DEFAULT_MIDI_OPTIONS, { fileName: 'take.wav', ceiling: 68 }).bytes);
    const ons = (p: Parsed) => p.events.filter((e) => (e.status & 0xf0) === 0x90).map((e) => e.data[0]);
    expect(ons(shown)).toEqual([69 + 2, 62, 66, 69, 74]);
    const sung = buildMidiExport(model, { ...DEFAULT_MIDI_OPTIONS, transposed: false }, { fileName: 'take.wav', ceiling: 68 });
    expect(ons(readMidi(sung.bytes))).toEqual([69, 60, 64, 67, 72]);
    expect(sung.fileName).toBe('take.mid');
    expect(buildMidiExport(model, DEFAULT_MIDI_OPTIONS, { fileName: 'take.wav', ceiling: 68 }).fileName).toBe('take_+2st.mid');
  });

  it('turns the sung contour into pitch bends inside ±2 st', () => {
    const model = buildDisplayModel(docFromResult(result), 0);
    const out = buildMidiExport(model, { ...DEFAULT_MIDI_OPTIONS, pitchBend: true }, { fileName: 'x.wav', ceiling: 68 });
    const m = readMidi(out.bytes);
    const bends = m.events.filter((e) => (e.status & 0xf0) === 0xe0).map((e) => (e.data[0] | (e.data[1] << 7)) - 8192);
    expect(bends.length).toBeGreaterThanOrEqual(model.notes.length);
    expect(Math.max(...bends.map(Math.abs))).toBeLessThanOrEqual(8192);
    expect(bends[bends.length - 1]).toBe(0); // reset after the last note
    const velocities = m.events.filter((e) => (e.status & 0xf0) === 0x90).map((e) => e.data[1]);
    velocities.forEach((v) => expect(v).toBeGreaterThanOrEqual(48));
  });
});

describe('project files', () => {
  const settings = { vocalCeilingMidi: 66, transpose: -2, labelMode: 'solfege' as const, solfegeDo: 'auto' as const, showContour: false, loop: { start: 0.4, end: 1.2, enabled: true } };

  it('round-trips edits, ceiling, transpose and loop', () => {
    let doc = docFromResult(result);
    doc = applyEdit(doc, 'octaveUp', new Set([result.notes[1].id]))!.doc;
    doc = applyEdit(doc, 'merge', new Set([doc.notes[2].id, doc.notes[3].id]))!.doc;
    doc = applyEdit(doc, 'delete', new Set([doc.notes[0].id]))!.doc;
    const project = createProject(audio, doc, settings, new Date('2026-12-10T09:00:00Z'));
    const text = JSON.stringify(project);
    expect(text.length).toBeLessThan(4000);

    const parsed = parseProject(text);
    expect(parsed.settings).toEqual(settings);
    const { doc: back, warnings } = docFromProject(parsed, result);
    expect(warnings).toEqual([]);
    expect(back.notes.map((n) => [n.midiNote, n.noteName])).toEqual(doc.notes.map((n) => [n.midiNote, n.noteName]));
    expect(back.hidden).toEqual(doc.hidden);
    // The corrected contour (octave fix + deleted range) is identical.
    const a = correctedMidi(doc);
    const b = correctedMidi(back);
    for (let i = 0; i < a.length; i++) expect(Number.isNaN(a[i]) ? Number.isNaN(b[i]) : Math.abs(a[i] - b[i]) < 1e-6).toBe(true);
    // Edits keep working after a reload (octave shift uses the restored shifts).
    const again = applyEdit(back, 'octaveDown', new Set([back.notes[0].id]))!.doc;
    expect(correctedMidi(again)[result.notes[1].frameStart + 4]).toBeCloseTo(result.track.midi[result.notes[1].frameStart + 4], 5);
  });

  it('recognises its audio and rejects bad files with readable errors', () => {
    const project = createProject(audio, docFromResult(result), settings);
    expect(matchAudio(project, audio)).toBe('same');
    expect(matchAudio(project, { ...audio, fingerprint: null })).toBe('likely');
    expect(matchAudio(project, { ...audio, fingerprint: 'zzz', fileName: 'other.wav' })).toBe('different');
    expect(sameParams(project.analysis.params, DEFAULT_PARAMS)).toBe(true);

    expect(() => parseProject('{nope')).toThrow(ProjectError);
    expect(() => parseProject('{"format":"something-else"}')).toThrow(/isn't a Contour project/);
    expect(() => parseProject('{"format":"contour-pitch-analysis","version":2}')).toThrow(/analysis data export/);
    expect(() => parseProject(JSON.stringify({ ...project, version: 99 }))).toThrow(/newer version/);
    const broken = JSON.parse(JSON.stringify(project));
    broken.annotations.notes[0].frames = 'x';
    expect(() => parseProject(JSON.stringify(broken))).toThrow(/note 1 has bad frames/);
  });

  it('clamps out-of-range data instead of producing invalid state', () => {
    const project = createProject(audio, docFromResult(result), { ...settings, vocalCeilingMidi: 200, transpose: 40 });
    const raw = JSON.parse(JSON.stringify(project));
    raw.settings.vocalCeilingMidi = 200;
    raw.settings.transpose = 40;
    raw.annotations.notes[0].frames = [-50, 999999];
    raw.annotations.notes[1].shifts = [[0, 10, 7]]; // not an octave: dropped
    raw.annotations.notes.push({ ...raw.annotations.notes[2] }); // duplicate id
    const p = parseProject(JSON.stringify(raw));
    expect(p.settings.vocalCeilingMidi).toBe(96);
    expect(p.settings.transpose).toBe(6);
    const { doc } = docFromProject(p, result);
    expect(doc.notes[0].frameStart).toBe(0);
    expect(doc.notes[0].frameEnd).toBe(result.track.length - 1);
    expect(new Set(doc.notes.map((n) => n.id)).size).toBe(doc.notes.length);
    expect(doc.notes.find((n) => n.id === result.notes[1].id)!.shifts).toEqual([
      { a: result.notes[1].frameStart, b: result.notes[1].frameEnd, shift: 0 },
    ]);
  });
});

describe('memory and identity helpers', () => {
  it('trims old undo steps once re-analyses exceed the byte budget', () => {
    const mk = () => docFromResult({ ...result, track: { ...result.track, midi: new Float32Array(result.track.midi) } });
    const docs = Array.from({ length: 10 }, mk);
    const perTrack = (() => {
      const t = docs[0].result.track;
      return t.time.byteLength + t.freq.byteLength + t.midi.byteLength + t.confidence.byteLength + t.rmsDb.byteLength;
    })();
    const kept = trimHistory(docs.slice(0, 9), docs[9], [], perTrack * 4);
    expect(kept.length).toBe(3); // 3 past + current fit in a 4-track budget
    expect(kept[0]).toBe(docs[6]);
    // Edits on the same analysis share one track and cost nothing extra.
    const same = docFromResult(result);
    expect(trimHistory([same, same, same], same, [], perTrack)).toHaveLength(3);
  });

  it('fingerprints bytes deterministically', () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    expect(cyrb53(a)).toBe(cyrb53(new Uint8Array([1, 2, 3, 4])));
    expect(cyrb53(a)).not.toBe(cyrb53(new Uint8Array([1, 2, 3, 5])));
    expect(cyrb53(a)).toMatch(/^[0-9a-f]{14}$/);
  });
});

describe('unsaved work', () => {
  it('counts note edits, not fresh analyses or saved states', () => {
    const fresh = docFromResult(result);
    expect(isPristine(fresh)).toBe(true);
    const edited = applyEdit(fresh, 'up', new Set([result.notes[0].id]))!.doc;
    expect(isPristine(edited)).toBe(false);
    const back = applyEdit(edited, 'down', new Set([result.notes[0].id]))!.doc;
    expect(isPristine(back)).toBe(true); // nudged back to where it was
    expect(isPristine(applyEdit(fresh, 'delete', new Set([result.notes[2].id]))!.doc)).toBe(false);
    expect(isPristine(applyEdit(fresh, 'octaveUp', new Set([result.notes[2].id]))!.doc)).toBe(false);
    expect(hasUnsavedWork({ doc: fresh, savedDoc: null })).toBe(false);
    expect(hasUnsavedWork({ doc: edited, savedDoc: fresh })).toBe(true);
    expect(hasUnsavedWork({ doc: edited, savedDoc: edited })).toBe(false);
  });
});
