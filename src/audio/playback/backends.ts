import { advance, type LoopRegion } from './loopMath';

/**
 * A backend plays the loaded audio from an offset, optionally looping, and
 * reports its *audible* position (already compensated for output latency).
 */
export interface Backend {
  readonly kind: 'buffer' | 'media';
  start(offset: number, loop: LoopRegion | null, rate: number): Promise<void>;
  stop(): void;
  position(): number;
  dispose(): void;
}

/**
 * The context time that is audible right now. `getOutputTimestamp` already
 * accounts for output latency and lets us interpolate between render quanta
 * with performance.now(), giving a jitter-free 60 fps playhead.
 */
export function audibleContextTime(ctx: AudioContext): number {
  const ts = ctx.getOutputTimestamp?.();
  if (ts && ts.contextTime !== undefined && ts.performanceTime && ts.contextTime > 0) {
    return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
  }
  return ctx.currentTime - (ctx.outputLatency || 0) - (ctx.baseLatency || 0);
}

/** Seconds of latency between the graph and the speakers (for media-clock compensation). */
export function outputLatency(ctx: AudioContext): number {
  return (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
}

/**
 * 1.0× path: AudioBufferSourceNode. Sample-accurate, gapless A–B looping via
 * the node's native loopStart/loopEnd, and a clock derived from the audio
 * hardware timestamp. Also used as a pitch-shifting fallback at other rates
 * if the media element can't play the file.
 */
export class BufferBackend implements Backend {
  readonly kind = 'buffer' as const;
  private src: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private offset = 0;
  private rate = 1;
  private loop: LoopRegion | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly buffer: AudioBuffer,
    private readonly out: AudioNode,
    private readonly onEnded: () => void,
  ) {}

  async start(offset: number, loop: LoopRegion | null, rate: number): Promise<void> {
    this.stop();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.playbackRate.value = rate;
    if (loop) {
      src.loop = true;
      src.loopStart = loop.start;
      src.loopEnd = loop.end;
    }
    src.connect(this.out);
    src.onended = () => {
      // Played to the end: release the node from the graph (stop() handles the other path).
      src.onended = null;
      src.disconnect();
      if (this.src !== src) return;
      this.src = null;
      this.onEnded();
    };
    const when = this.ctx.currentTime;
    src.start(when, offset);
    this.src = src;
    this.startedAt = when;
    this.offset = offset;
    this.rate = rate;
    this.loop = loop;
  }

  position(): number {
    if (!this.src) return this.offset;
    const elapsed = (audibleContextTime(this.ctx) - this.startedAt) * this.rate;
    return advance(this.offset, elapsed, this.buffer.duration, this.loop);
  }

  stop(): void {
    const s = this.src;
    if (!s) return;
    this.offset = this.position();
    this.src = null;
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* not started */
    }
    s.disconnect();
  }

  dispose(): void {
    this.stop();
  }
}

type PitchPreservingAudio = HTMLAudioElement & {
  preservesPitch?: boolean;
  mozPreservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
};

/**
 * Varispeed path: an HTMLAudioElement with preservesPitch, routed through a
 * MediaElementAudioSourceNode into the shared graph. The browser's own
 * time-stretcher keeps pitch constant at 0.5×–1.25×. The media clock is
 * coarse, so position is extrapolated from the last observed currentTime.
 * The A–B loop is enforced by a timer that seeks back at the loop end.
 */
export class MediaBackend implements Backend {
  readonly kind = 'media' as const;
  private readonly el: PitchPreservingAudio;
  private readonly node: MediaElementAudioSourceNode;
  private running = false;
  private rate = 1;
  private loop: LoopRegion | null = null;
  private anchorMedia = 0;
  private anchorPerf = 0;
  private lastRaw = -1;
  private lastOut = 0;
  private loopTimer = 0;

  constructor(
    private readonly ctx: AudioContext,
    url: string,
    out: AudioNode,
    private readonly onEnded: () => void,
  ) {
    const el = new Audio() as PitchPreservingAudio;
    el.preload = 'auto';
    el.src = url;
    el.preservesPitch = true;
    el.mozPreservesPitch = true;
    el.webkitPreservesPitch = true;
    el.addEventListener('ended', () => {
      if (!this.running) return;
      this.running = false;
      this.lastOut = el.duration || this.lastOut;
      this.onEnded();
    });
    el.addEventListener('seeked', () => this.reanchor());
    el.addEventListener('playing', () => this.reanchor());
    this.el = el;
    this.node = ctx.createMediaElementSource(el);
    this.node.connect(out);
  }

  /** Resolves once the element can play, rejects on decode error or timeout. */
  ready(timeoutMs = 4000): Promise<void> {
    if (this.el.readyState >= 2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = (err?: Error) => {
        clearTimeout(timer);
        this.el.removeEventListener('canplay', ok);
        this.el.removeEventListener('error', bad);
        if (err) reject(err);
        else resolve();
      };
      const ok = () => done();
      const bad = () => done(new Error('Media element could not decode this file'));
      const timer = setTimeout(() => done(new Error('Media element timed out')), timeoutMs);
      this.el.addEventListener('canplay', ok);
      this.el.addEventListener('error', bad);
      this.el.load();
    });
  }

  async start(offset: number, loop: LoopRegion | null, rate: number): Promise<void> {
    await this.ready();
    this.rate = rate;
    this.loop = loop;
    this.el.defaultPlaybackRate = rate;
    this.el.playbackRate = rate;
    this.el.currentTime = offset;
    this.lastOut = offset;
    this.anchorMedia = offset;
    this.anchorPerf = performance.now();
    this.lastRaw = offset;
    this.running = true;
    await this.el.play();
    this.scheduleLoopCheck();
  }

  /** Media time now: last observed currentTime extrapolated with the wall clock. */
  private rawEstimate(): number {
    const raw = this.el.currentTime;
    const now = performance.now();
    if (raw !== this.lastRaw) {
      this.lastRaw = raw;
      this.anchorMedia = raw;
      this.anchorPerf = now;
    }
    const moving = !this.el.paused && !this.el.seeking && this.el.readyState >= 3;
    const est = this.anchorMedia + (moving ? ((now - this.anchorPerf) / 1000) * this.rate : 0);
    return Math.min(est, this.anchorMedia + 0.35); // never run far ahead of a stalled element
  }

  position(): number {
    if (!this.running) return this.lastOut;
    let audible = this.rawEstimate() - outputLatency(this.ctx) * this.rate;
    if (this.loop && this.anchorMedia >= this.loop.start) audible = Math.max(this.loop.start, audible);
    // Monotonic between discontinuities, so the playhead never jitters backwards.
    if (audible < this.lastOut && this.lastOut - audible < 0.08) audible = this.lastOut;
    this.lastOut = audible;
    return audible;
  }

  stop(): void {
    if (this.running) this.lastOut = this.position();
    this.running = false;
    clearTimeout(this.loopTimer);
    this.el.pause();
  }

  dispose(): void {
    this.stop();
    this.node.disconnect();
    this.el.removeAttribute('src');
    this.el.load();
  }

  private reanchor(): void {
    this.lastRaw = this.el.currentTime;
    this.anchorMedia = this.lastRaw;
    this.anchorPerf = performance.now();
  }

  /** Sleeps until just before the loop end, then polls tightly and seeks back. */
  private scheduleLoopCheck(): void {
    clearTimeout(this.loopTimer);
    const loop = this.loop;
    if (!this.running || !loop) return;
    const raw = this.rawEstimate();
    if (raw >= loop.end - 0.004) {
      this.el.currentTime = loop.start;
      this.anchorMedia = loop.start;
      this.anchorPerf = performance.now();
      this.lastRaw = -1;
      this.lastOut = loop.start;
      this.loopTimer = window.setTimeout(() => this.scheduleLoopCheck(), 20);
      return;
    }
    const msLeft = ((loop.end - raw) / this.rate) * 1000;
    this.loopTimer = window.setTimeout(() => this.scheduleLoopCheck(), msLeft > 40 ? msLeft - 25 : 2);
  }
}
