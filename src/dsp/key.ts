import type { NoteBlock } from '../types/audio';

/**
 * Key estimation (Krumhansl–Kessler profiles, duration-weighted pitch-class
 * histogram) and movable-do solfège labelling.
 */

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

/** Chromatic movable-do syllables, ascending (raised forms). */
export const SOLFEGE = ['Do', 'Di', 'Re', 'Ri', 'Mi', 'Fa', 'Fi', 'Sol', 'Si', 'La', 'Li', 'Ti'] as const;

/** Pitch-class names used by the "Do =" picker. */
export const PC_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

export interface KeyEstimate {
  tonic: number;
  mode: 'major' | 'minor';
  /** Pearson correlation of the best match (−1..1). */
  score: number;
  /** Pitch class that is "Do" (la-based minor: relative major tonic). */
  doPc: number;
  label: string;
}

const pc = (n: number) => ((n % 12) + 12) % 12;

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function estimateKey(notes: NoteBlock[]): KeyEstimate | null {
  const hist = new Array<number>(12).fill(0);
  for (const n of notes) hist[pc(n.midiNote)] += n.endTime - n.startTime;
  if (hist.every((v) => v === 0)) return null;

  let best: Omit<KeyEstimate, 'doPc' | 'label'> = { tonic: 0, mode: 'major', score: -Infinity };
  for (let t = 0; t < 12; t++) {
    const rot = (profile: number[]) => profile.map((_, i) => profile[pc(i - t)]);
    const maj = pearson(hist, rot(MAJOR));
    const min = pearson(hist, rot(MINOR));
    if (maj > best.score) best = { tonic: t, mode: 'major', score: maj };
    if (min > best.score) best = { tonic: t, mode: 'minor', score: min };
  }
  const doPc = best.mode === 'major' ? best.tonic : pc(best.tonic + 3);
  const label = `${best.mode === 'major' ? MAJOR_NAMES[best.tonic] : MINOR_NAMES[best.tonic]} ${best.mode}`;
  return { ...best, doPc, label };
}

export function solfegeName(midi: number, doPc: number): string {
  return SOLFEGE[pc(Math.round(midi) - doPc)];
}
