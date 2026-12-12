/**
 * Median filter that respects voicing: it runs independently inside each
 * contiguous run of finite values (NaN = unvoiced), so silence never drags
 * a note's edge and separate phrases never bleed into each other.
 * Short windows (3–9 frames) remove octave blips and jitter while keeping
 * vibrato (≈ 150 ms period) intact.
 */
export function medianFilterVoiced(values: Float32Array, window: number): Float32Array {
  const out = new Float32Array(values);
  const w = Math.max(1, Math.floor(window) | 1);
  if (w === 1) return out;
  const half = w >> 1;
  const scratch = new Float64Array(w);
  const n = values.length;

  let i = 0;
  while (i < n) {
    if (!Number.isFinite(values[i])) {
      i++;
      continue;
    }
    let end = i;
    while (end + 1 < n && Number.isFinite(values[end + 1])) end++;

    for (let k = i; k <= end; k++) {
      const lo = Math.max(i, k - half);
      const hi = Math.min(end, k + half);
      const len = hi - lo + 1;
      for (let j = 0; j < len; j++) scratch[j] = values[lo + j];
      const view = scratch.subarray(0, len).sort();
      out[k] = len & 1 ? view[len >> 1] : 0.5 * (view[(len >> 1) - 1] + view[len >> 1]);
    }
    i = end + 1;
  }
  return out;
}

/** Clears voiced runs shorter than `minFrames` (isolated blips) to NaN. Mutates in place. */
export function removeShortRuns(values: Float32Array, minFrames: number): void {
  const n = values.length;
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(values[i])) {
      i++;
      continue;
    }
    let end = i;
    while (end + 1 < n && Number.isFinite(values[end + 1])) end++;
    if (end - i + 1 < minFrames) values.fill(NaN, i, end + 1);
    i = end + 1;
  }
}

/**
 * Trims frames at the ragged edges of voiced runs that jump more than
 * `maxJump` semitones from their inward neighbour. Onsets and decays are
 * where YIN most often lands on the wrong period, and the median filter's
 * truncated window can't outvote them there. Real scoops move far less than
 * two semitones per frame, so they survive. Mutates in place.
 */
export function trimEdgeJumps(values: Float32Array, maxJump = 2, maxTrim = 3): void {
  const n = values.length;
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(values[i])) {
      i++;
      continue;
    }
    let s = i;
    let e = i;
    while (e + 1 < n && Number.isFinite(values[e + 1])) e++;
    const next = e + 1;
    for (let k = 0; k < maxTrim && e - s >= 3 && Math.abs(values[s] - values[s + 1]) > maxJump; k++) values[s++] = NaN;
    for (let k = 0; k < maxTrim && e - s >= 3 && Math.abs(values[e] - values[e - 1]) > maxJump; k++) values[e--] = NaN;
    i = next;
  }
}
