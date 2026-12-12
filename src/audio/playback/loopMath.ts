/** Pure transport math shared by the playback backends (unit-tested). */

export interface LoopRegion {
  start: number;
  end: number;
}

/** Shortest loop the engine accepts (seconds). */
export const MIN_LOOP_SECONDS = 0.05;

/** Orders, clamps and validates a region; null if it's too short. */
export function normalizeLoop(a: number, b: number, duration: number): LoopRegion | null {
  const start = Math.max(0, Math.min(a, b));
  const end = Math.min(duration, Math.max(a, b));
  return end - start >= MIN_LOOP_SECONDS ? { start, end } : null;
}

/**
 * Where playback should begin for a requested position. With an active loop,
 * playback is confined to it: anything outside starts at the loop start.
 * Without a loop, pressing play at the very end restarts from 0.
 */
export function startPosition(requested: number, duration: number, loop: LoopRegion | null): number {
  if (loop) return requested < loop.start || requested >= loop.end - 1e-3 ? loop.start : requested;
  return requested >= duration - 0.01 ? 0 : Math.max(0, requested);
}

/**
 * Media position after `elapsed` media-seconds from `offset`, wrapping inside
 * the loop exactly as AudioBufferSourceNode does natively.
 */
export function advance(offset: number, elapsed: number, duration: number, loop: LoopRegion | null): number {
  const p = offset + Math.max(0, elapsed);
  if (loop && offset < loop.end && p >= loop.end) {
    const len = loop.end - loop.start;
    return loop.start + ((p - loop.start) % len);
  }
  return Math.min(p, duration);
}
