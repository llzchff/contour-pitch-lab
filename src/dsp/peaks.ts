import type { PeakLevel, PeakPyramid } from '../types/audio';

/** Min/max per bucket, interleaved [min, max, …]. */
export function computePeakLevel(pcm: Float32Array, samplesPerBucket: number): PeakLevel {
  const bucketCount = Math.max(1, Math.ceil(pcm.length / samplesPerBucket));
  const data = new Float32Array(bucketCount * 2);
  for (let b = 0; b < bucketCount; b++) {
    const start = b * samplesPerBucket;
    const end = Math.min(pcm.length, start + samplesPerBucket);
    let lo = 0;
    let hi = 0;
    for (let i = start; i < end; i++) {
      const v = pcm[i];
      if (v < lo) lo = v;
      else if (v > hi) hi = v;
    }
    data[2 * b] = lo;
    data[2 * b + 1] = hi;
  }
  return { samplesPerBucket, bucketCount, data };
}

/** Coarsen a level by an integer factor (min of mins, max of maxes). */
function coarsen(level: PeakLevel, factor: number): PeakLevel {
  const bucketCount = Math.ceil(level.bucketCount / factor);
  const data = new Float32Array(bucketCount * 2);
  for (let b = 0; b < bucketCount; b++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(level.bucketCount, (b + 1) * factor);
    for (let j = b * factor; j < end; j++) {
      if (level.data[2 * j] < lo) lo = level.data[2 * j];
      if (level.data[2 * j + 1] > hi) hi = level.data[2 * j + 1];
    }
    data[2 * b] = lo;
    data[2 * b + 1] = hi;
  }
  return { samplesPerBucket: level.samplesPerBucket * factor, bucketCount, data };
}

/**
 * Peak pyramid: finest level has `baseBucket` samples per bucket, each next
 * level is `factor`× coarser, stopping once a level has ≤ `minBuckets` buckets.
 * A renderer picks the coarsest level that still has ≥ 1 bucket per pixel.
 */
export function buildPeakPyramid(pcm: Float32Array, sampleRate: number, baseBucket = 32, factor = 4, minBuckets = 1024): PeakPyramid {
  const levels: PeakLevel[] = [computePeakLevel(pcm, baseBucket)];
  while (levels[levels.length - 1].bucketCount > minBuckets) {
    levels.push(coarsen(levels[levels.length - 1], factor));
  }
  return { sampleRate, levels };
}

/** Pick the coarsest level with at least `bucketsWanted` buckets over the full file. */
export function pickPeakLevel(pyramid: PeakPyramid, bucketsWanted: number): PeakLevel {
  let chosen = pyramid.levels[0];
  for (const level of pyramid.levels) if (level.bucketCount >= bucketsWanted) chosen = level;
  return chosen;
}

/** Peak data occupies several typed arrays; list their buffers for postMessage transfer. */
export function pyramidTransferables(p: PeakPyramid): ArrayBuffer[] {
  return p.levels.map((l) => l.data.buffer as ArrayBuffer);
}
