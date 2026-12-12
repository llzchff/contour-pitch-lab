import type { NoteBlock } from '../types/audio';

export interface CeilingStats {
  count: number;
  seconds: number;
  /** Highest offending note, if any. */
  peakMidi: number | null;
}

export function ceilingStats(notes: NoteBlock[], ceilingMidi: number): CeilingStats {
  let count = 0;
  let seconds = 0;
  let peak: number | null = null;
  for (const n of notes) {
    if (n.midiNote > ceilingMidi) {
      count++;
      seconds += n.endTime - n.startTime;
      peak = peak === null ? n.midiNote : Math.max(peak, n.midiNote);
    }
  }
  return { count, seconds, peakMidi: peak };
}

/** Seconds spent on each quantized note, keyed by MIDI number. */
export function timePerNote(notes: NoteBlock[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const n of notes) m.set(n.midiNote, (m.get(n.midiNote) ?? 0) + (n.endTime - n.startTime));
  return m;
}

/** "Nice" tick step (seconds) so ticks land roughly `targetPx` apart. */
export function niceTimeStep(duration: number, widthPx: number, targetPx = 90): number {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const raw = (duration / Math.max(1, widthPx)) * targetPx;
  return steps.find((s) => s >= raw) ?? 600;
}

/** Voice-type presets for the ceiling picker (typical comfortable top notes). */
export const VOICE_PRESETS = [
  { label: 'Bass', midi: 64 },
  { label: 'Bari', midi: 67 },
  { label: 'Tenor', midi: 72 },
  { label: 'Alto', midi: 77 },
  { label: 'Mezzo', midi: 81 },
  { label: 'Sop', midi: 84 },
] as const;
