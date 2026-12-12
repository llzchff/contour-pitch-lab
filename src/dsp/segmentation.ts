import type { AnalysisParams, NoteBlock, PitchTrack } from '../types/audio';
import { midiToNoteName } from './pitch';

/**
 * Note segmentation: continuous pitch → quantized semitone blocks.
 *
 * 1. Phrases: voiced frames separated by unvoiced gaps ≤ gapBridgeMs are one phrase.
 * 2. Inside a phrase a note holds a running mean pitch. A frame further than
 *    SPLIT_SEMITONES from it opens a *candidate*; the candidate only becomes a
 *    new note once it has stayed self-consistent for minNoteDurationMs.
 *    Vibrato and brief scoops therefore never split a note, but a held change does.
 *    Excursion/transition frames extend a note's time span without biasing its pitch.
 * 3. Clean-up: notes shorter than minNoteDurationMs merge into the closer
 *    neighbour in the same phrase (or are dropped if isolated); adjacent notes
 *    that quantize to the same semitone are joined.
 */

export const SPLIT_SEMITONES = 0.6;

interface Segment {
  first: number;
  last: number;
  sum: number;
  count: number;
  confSum: number;
  phrase: number;
}

const mean = (s: Segment) => s.sum / s.count;
const spanFrames = (s: Segment) => s.last - s.first + 1;

function seed(i: number, m: number, conf: number, phrase: number): Segment {
  return { first: i, last: i, sum: m, count: 1, confSum: conf, phrase };
}

function add(s: Segment, i: number, m: number, conf: number): void {
  s.last = i;
  s.sum += m;
  s.count++;
  s.confSum += conf;
}

export type SegmentationParams = Pick<AnalysisParams, 'minNoteDurationMs' | 'gapBridgeMs'>;

export function segmentNotes(track: PitchTrack, params: SegmentationParams): NoteBlock[] {
  const { midi, confidence, length, hopSeconds } = track;
  const hopMs = hopSeconds * 1000;
  const gapFrames = Math.max(0, Math.round(params.gapBridgeMs / hopMs));
  const minFrames = Math.max(1, Math.round(params.minNoteDurationMs / hopMs));

  const raw: Segment[] = [];
  let seg: Segment | null = null;
  let cand: Segment | null = null;
  let phrase = -1;
  let lastVoiced = -Infinity;

  const flush = () => {
    if (seg) {
      if (cand) seg.last = cand.last;
      raw.push(seg);
    }
    seg = null;
    cand = null;
  };

  for (let i = 0; i < length; i++) {
    const m = midi[i];
    if (!Number.isFinite(m)) continue;
    const conf = confidence[i];

    if (i - lastVoiced - 1 > gapFrames) {
      flush();
      phrase++;
    }
    lastVoiced = i;

    if (!seg) {
      seg = seed(i, m, conf, phrase);
      continue;
    }
    const current: Segment = seg;

    if (Math.abs(m - mean(current)) <= SPLIT_SEMITONES) {
      cand = null; // excursion ended; its frames are covered by extending `last`
      add(current, i, m, conf);
      continue;
    }

    if (cand && Math.abs(m - mean(cand)) > SPLIT_SEMITONES) cand = null; // unstable transition
    if (cand) add(cand, i, m, conf);
    else cand = seed(i, m, conf, phrase);

    if (spanFrames(cand) >= minFrames) {
      current.last = cand.first - 1;
      raw.push(current);
      seg = cand;
      cand = null;
    }
  }
  flush();

  // Merge or drop segments shorter than the minimum duration.
  const merged: Segment[] = [];
  for (let k = 0; k < raw.length; k++) {
    const s = raw[k];
    if (spanFrames(s) >= minFrames) {
      merged.push(s);
      continue;
    }
    const prev = merged.length ? merged[merged.length - 1] : null;
    const next = k + 1 < raw.length ? raw[k + 1] : null;
    const prevOk = prev && prev.phrase === s.phrase ? prev : null;
    const nextOk = next && next.phrase === s.phrase ? next : null;
    if (prevOk && nextOk) {
      const toPrev = Math.abs(mean(prevOk) - mean(s)) <= Math.abs(mean(nextOk) - mean(s));
      if (toPrev) prevOk.last = s.last;
      else nextOk.first = s.first;
    } else if (prevOk) {
      prevOk.last = s.last;
    } else if (nextOk) {
      nextOk.first = s.first;
    }
    // else: isolated blip — dropped.
  }

  // Join neighbours in the same phrase that quantize to the same semitone.
  const joined: Segment[] = [];
  for (const s of merged) {
    const prev = joined.length ? joined[joined.length - 1] : null;
    if (prev && prev.phrase === s.phrase && Math.round(mean(prev)) === Math.round(mean(s))) {
      prev.last = s.last;
      prev.sum += s.sum;
      prev.count += s.count;
      prev.confSum += s.confSum;
    } else {
      joined.push({ ...s });
    }
  }

  const half = hopSeconds / 2;
  return joined.map((s) => {
    const avg = mean(s);
    const midiNote = Math.round(avg);
    return {
      id: `n${s.first}`,
      startTime: Math.max(0, track.time[s.first] - half),
      endTime: track.time[s.last] + half,
      midiNote,
      noteName: midiToNoteName(midiNote),
      avgCentsOffset: Math.round((avg - midiNote) * 1000) / 10,
      frameStart: s.first,
      frameEnd: s.last,
      meanConfidence: s.confSum / s.count,
    };
  });
}
