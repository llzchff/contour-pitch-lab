import { estimateKey } from '../dsp/key';
import { midiToNoteName } from '../dsp/pitch';
import { MICRO_NOTE_MS, type DisplayModel } from '../editing/model';
import type { NoteBlock } from '../types/audio';
import { encodeMidi, keySignatureSharps, type MidiNote, type MidiPitchBend } from './midi';

/**
 * Turns the edited annotation (what the piano roll shows) into a Type 0 MIDI
 * file. Notes keep their exact start and end times; the tempo only decides how
 * a DAW draws its bar grid.
 */

export interface MidiExportOptions {
  bpm: number;
  /** Write displayed (transposed) pitches instead of the pitches that were sung. */
  transposed: boolean;
  /** Note velocity from each note's loudness, or one fixed value. */
  velocity: 'loudness' | 'fixed';
  /** Leave out notes shorter than MICRO_NOTE_MS. */
  skipMicro: boolean;
  /** Add the sung intonation (vibrato, scoops, drift) as pitch-bend data. */
  pitchBend: boolean;
  /** General MIDI program, or null for none. */
  program: number | null;
}

export const DEFAULT_MIDI_OPTIONS: MidiExportOptions = {
  bpm: 120,
  transposed: true,
  velocity: 'loudness',
  skipMicro: false,
  pitchBend: false,
  program: 53,
};

export const MIDI_PROGRAMS: { value: number | null; label: string }[] = [
  { value: 53, label: 'Voice Oohs' },
  { value: 52, label: 'Choir Aahs' },
  { value: 54, label: 'Synth Voice' },
  { value: 0, label: 'Piano' },
  { value: 73, label: 'Flute' },
  { value: null, label: 'None' },
];

export const FIXED_VELOCITY = 96;
/** Pitch-bend range written to the file (RPN 0), in semitones. */
export const BEND_RANGE = 2;
/** ≈1 ¢ at a ±2 st range: smaller changes are not written. */
const BEND_STEP = Math.round(8192 / (BEND_RANGE * 100));

export interface MidiExport {
  bytes: Uint8Array;
  fileName: string;
  noteCount: number;
  skipped: number;
  bendCount: number;
  key: string | null;
}

export function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'take';
}

/** Mean frame loudness (dBFS) over a note's voiced frames. */
function noteLoudness(model: DisplayModel, n: NoteBlock): number {
  const { rmsDb } = model.track;
  let sum = 0;
  let count = 0;
  for (let i = n.frameStart; i <= n.frameEnd && i < rmsDb.length; i++) {
    if (!Number.isFinite(model.midi[i]) || !Number.isFinite(rmsDb[i])) continue;
    sum += rmsDb[i];
    count++;
  }
  return count ? sum / count : -Infinity;
}

export function buildMidiExport(
  model: DisplayModel,
  opts: MidiExportOptions,
  meta: { fileName: string; ceiling: number },
): MidiExport {
  const shift = opts.transposed ? 0 : -model.transpose;
  const all = [...model.notes].sort((a, b) => a.startTime - b.startTime);
  const notes = opts.skipMicro ? all.filter((n) => (n.endTime - n.startTime) * 1000 >= MICRO_NOTE_MS) : all;

  let velocities: number[];
  if (opts.velocity === 'loudness') {
    const db = notes.map((n) => noteLoudness(model, n));
    const finite = db.filter(Number.isFinite);
    const loudest = finite.length ? Math.max(...finite) : 0;
    velocities = db.map((d) => (Number.isFinite(d) ? Math.round(48 + Math.min(1, Math.max(0, (d - loudest + 24) / 24)) * 72) : 64));
  } else {
    velocities = notes.map(() => FIXED_VELOCITY);
  }

  const midiNotes: MidiNote[] = notes.map((n, i) => ({
    start: n.startTime,
    end: n.endTime,
    midi: n.midiNote + shift,
    velocity: velocities[i],
  }));

  const bends: MidiPitchBend[] = [];
  if (opts.pitchBend) {
    const { time } = model.track;
    const toBend = (dev: number) => Math.round((Math.max(-BEND_RANGE, Math.min(BEND_RANGE, dev)) / BEND_RANGE) * 8192);
    for (const n of notes) {
      let last: number | null = null;
      for (let i = n.frameStart; i <= n.frameEnd && i < model.midi.length; i++) {
        const m = model.midi[i];
        if (!Number.isFinite(m)) continue;
        const v = toBend(m - n.midiNote);
        if (last === null) {
          bends.push({ time: n.startTime, value: v }); // sits on the note-on's tick, written just before it
          last = v;
        } else if (Math.abs(v - last) >= BEND_STEP) {
          const t = Math.min(n.endTime, Math.max(n.startTime, time[i]));
          bends.push({ time: t, value: v });
          last = v;
        }
      }
      if (last === null) bends.push({ time: n.startTime, value: 0 });
    }
    if (notes.length) bends.push({ time: notes[notes.length - 1].endTime, value: 0 });
  }

  const key = estimateKey(midiNotes.map((n, i) => ({ ...notes[i], midiNote: n.midi })));
  const stem = fileStem(meta.fileName);
  const t = opts.transposed ? model.transpose : 0;
  const text = ['Exported from Contour · Vocal Pitch Lab (analyzed locally in the browser)'];
  if (t) text.push(`Transposed ${t > 0 ? '+' : ''}${t} semitones from the sung pitch`);
  text.push(`Vocal ceiling ${midiToNoteName(meta.ceiling)}`);

  const bytes = encodeMidi({
    notes: midiNotes,
    bpm: opts.bpm,
    trackName: stem,
    text,
    program: opts.program,
    keySignature: key ? { sharps: keySignatureSharps(key.tonic, key.mode === 'minor'), minor: key.mode === 'minor' } : null,
    bends,
    bendRange: BEND_RANGE,
  });

  return {
    bytes,
    fileName: `${stem}${t ? `_${t > 0 ? '+' : ''}${t}st` : ''}.mid`,
    noteCount: midiNotes.length,
    skipped: all.length - notes.length,
    bendCount: bends.length,
    key: key?.label ?? null,
  };
}
