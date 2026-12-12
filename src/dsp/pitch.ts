/** Pitch ↔ frequency ↔ note-name helpers. Pure, dependency-free. */

export const A4_HZ = 440;
export const A4_MIDI = 69;

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function hzToMidi(hz: number): number {
  return A4_MIDI + 12 * Math.log2(hz / A4_HZ);
}

export function midiToHz(midi: number): number {
  return A4_HZ * Math.pow(2, (midi - A4_MIDI) / 12);
}

/** Scientific pitch notation: 60 → "C4", 61 → "C#4". */
export function midiToNoteName(midi: number): string {
  const n = Math.round(midi);
  const pc = ((n % 12) + 12) % 12;
  const octave = Math.floor(n / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

/** Cents between a fractional MIDI value and its nearest semitone. */
export function centsFromNearest(midiFloat: number): number {
  return (midiFloat - Math.round(midiFloat)) * 100;
}

export function formatCents(cents: number, digits = 0): string {
  const v = Number(cents.toFixed(digits));
  if (v === 0) return `±0${digits ? '.' + '0'.repeat(digits) : ''}¢`;
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}¢`;
}
