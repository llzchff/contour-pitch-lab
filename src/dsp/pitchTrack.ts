import type { PitchFrame, PitchTrack } from '../types/audio';

/** Object view of one frame of a columnar PitchTrack. */
export function getFrame(track: PitchTrack, i: number): PitchFrame {
  return {
    time: track.time[i],
    freq: track.freq[i],
    midiFloat: track.midi[i],
    confidence: track.confidence[i],
  };
}

/** Materialise all frames as objects (e.g. for JSON export). Allocates; avoid in render loops. */
export function toFrames(track: PitchTrack, voicedOnly = false): PitchFrame[] {
  const out: PitchFrame[] = [];
  for (let i = 0; i < track.length; i++) {
    if (voicedOnly && !(track.freq[i] > 0)) continue;
    out.push(getFrame(track, i));
  }
  return out;
}

/** Index of the frame nearest to `seconds` (clamped). */
export function frameIndexAt(track: PitchTrack, seconds: number): number {
  const i = Math.round(seconds / track.hopSeconds);
  return Math.min(track.length - 1, Math.max(0, i));
}

export function isVoiced(track: PitchTrack, i: number): boolean {
  return track.freq[i] > 0;
}
