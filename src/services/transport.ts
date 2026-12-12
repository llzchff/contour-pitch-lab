/**
 * Transport actions: keep the store (UI) and the playback engine in sync.
 * Components call these instead of touching the engine directly.
 */
import { player } from '../audio/playback/engine';
import { normalizeLoop, type LoopRegion } from '../audio/playback/loopMath';
import { viewport } from '../roll/viewport';
import { useStudio } from '../state/store';

player.subscribe((s) => useStudio.setState({ isPlaying: s.playing, pitchPreserved: s.pitchPreserved }));

export function setPlaybackRate(rate: number): void {
  useStudio.setState({ playbackRate: rate });
  player.setRate(rate);
}

export function setLoop(region: LoopRegion | null, enabled?: boolean): void {
  const dur = player.duration || useStudio.getState().audio?.duration || 0;
  const loop = region ? normalizeLoop(region.start, region.end, dur) : null;
  const loopEnabled = loop ? (enabled ?? useStudio.getState().loopEnabled) : false;
  useStudio.setState({ loop, loopEnabled });
  player.setLoop(loop, loopEnabled);
}

/** Toggle looping; with no region yet, loop the middle half of the visible window. */
export function toggleLoop(): void {
  const { loop, loopEnabled, audio } = useStudio.getState();
  if (!audio) return;
  if (!loop) {
    const { t0, t1 } = viewport.current;
    const span = t1 - t0;
    setLoop({ start: t0 + span * 0.25, end: t0 + span * 0.75 }, true);
    return;
  }
  setLoop(loop, !loopEnabled);
}

/** Set the loop start (A) or end (B) at the playhead. */
export function setLoopPoint(which: 'start' | 'end'): void {
  const { loop, audio } = useStudio.getState();
  if (!audio) return;
  const t = player.currentTime;
  const cur = loop ?? { start: 0, end: audio.duration };
  const next = which === 'start' ? { start: t, end: Math.max(cur.end, t + 0.5) } : { start: Math.min(cur.start, t - 0.5), end: t };
  setLoop(next, true);
}

export function clearLoop(): void {
  setLoop(null, false);
}

/** Seek; if the target is off-screen, bring it into view. */
export function seekTo(time: number): void {
  player.seek(time);
  const { t0, t1 } = viewport.target;
  if (time < t0 || time > t1) {
    const span = t1 - t0;
    viewport.setTimeWindow(time - span * 0.25, time + span * 0.75);
  }
}
