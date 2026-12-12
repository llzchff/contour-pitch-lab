import { getAudioContext } from '../decoder';
import { BufferBackend, MediaBackend, type Backend } from './backends';
import { normalizeLoop, startPosition, type LoopRegion } from './loopMath';

export type { LoopRegion } from './loopMath';

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25] as const;

export interface EngineState {
  playing: boolean;
  rate: number;
  loop: LoopRegion | null;
  loopEnabled: boolean;
  /** Which path is (or will be) used: 'buffer' at 1×, 'media' when varispeed. */
  backend: 'buffer' | 'media' | null;
  /** False when varispeed had to fall back to pitch-shifting buffer playback. */
  pitchPreserved: boolean;
}

type Listener = (s: EngineState) => void;

/**
 * Transport facade over two backends:
 *  • 1.0× → AudioBufferSourceNode (sample-accurate, gapless native A–B loop)
 *  • other rates → HTMLAudioElement with preservesPitch via MediaElementAudioSourceNode
 * Switching rate mid-playback hands over at the current audible position.
 */
export class PlaybackEngine {
  private buffer: AudioBuffer | null = null;
  private url: string | null = null;
  private out: GainNode | null = null;
  private bufferBackend: BufferBackend | null = null;
  private mediaBackend: MediaBackend | null = null;
  private mediaFailed = false;
  private active: Backend | null = null;
  private pausedAt = 0;
  private generation = 0;
  private listeners = new Set<Listener>();
  private s: EngineState = { playing: false, rate: 1, loop: null, loopEnabled: false, backend: null, pitchPreserved: true };

  get state(): EngineState {
    return this.s;
  }
  get isPlaying(): boolean {
    return this.s.playing;
  }
  get duration(): number {
    return this.buffer?.duration ?? 0;
  }
  /** Output node (post-gain) — handy for meters/analysers. */
  get output(): AudioNode {
    return this.ensureOut();
  }

  /** Audible position in seconds (latency compensated while playing). */
  get currentTime(): number {
    if (this.s.playing && this.active) return Math.min(this.duration, this.active.position());
    return this.pausedAt;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Attach decoded audio (for 1×) and the original file (for pitch-preserving varispeed). */
  load(buffer: AudioBuffer, file: Blob | null): void {
    this.unload();
    this.buffer = buffer;
    this.url = file ? URL.createObjectURL(file) : null;
    this.mediaFailed = !file;
    this.pausedAt = 0;
    this.patch({ loop: null, loopEnabled: false, backend: null, pitchPreserved: true });
  }

  unload(): void {
    this.generation++;
    this.stopActive();
    this.bufferBackend?.dispose();
    this.mediaBackend?.dispose();
    this.bufferBackend = null;
    this.mediaBackend = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.buffer = null;
    this.pausedAt = 0;
    this.patch({ playing: false, backend: null });
  }

  async play(from?: number): Promise<void> {
    if (!this.buffer) return;
    const gen = ++this.generation;
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();
    const loop = this.effectiveLoop();
    const pos = startPosition(from ?? this.currentTime, this.duration, loop);
    this.stopActive();
    this.pausedAt = pos;

    const { rate } = this.s;
    let backend: Backend = this.getBufferBackend();
    let pitchPreserved = true;
    if (rate !== 1) {
      const media = this.getMediaBackend();
      if (media) backend = media;
      else pitchPreserved = false;
    }
    try {
      await backend.start(pos, loop, rate);
    } catch {
      // Media path failed: fall back to buffer playback (pitch follows speed).
      this.mediaFailed = true;
      backend = this.getBufferBackend();
      pitchPreserved = false;
      await backend.start(pos, loop, rate);
    }
    if (gen !== this.generation) {
      backend.stop();
      return;
    }
    this.active = backend;
    this.patch({ playing: true, backend: backend.kind, pitchPreserved });
  }

  pause(): void {
    if (!this.s.playing) return;
    this.generation++;
    this.pausedAt = this.currentTime;
    this.stopActive();
    this.patch({ playing: false });
  }

  toggle(): void {
    if (this.s.playing) this.pause();
    else void this.play();
  }

  /** Stop and rewind (to the loop start when looping). */
  stop(): void {
    this.generation++;
    this.stopActive();
    this.pausedAt = this.effectiveLoop()?.start ?? 0;
    this.patch({ playing: false });
  }

  seek(seconds: number): void {
    const t = Math.min(Math.max(0, seconds), this.duration);
    if (this.s.playing) void this.play(t);
    else this.pausedAt = t;
  }

  setRate(rate: number): void {
    if (rate === this.s.rate) return;
    this.patch({ rate });
    if (this.s.playing) void this.play(this.currentTime);
  }

  setLoop(region: LoopRegion | null, enabled: boolean): void {
    const loop = region ? normalizeLoop(region.start, region.end, this.duration || region.end) : null;
    const changed =
      enabled !== this.s.loopEnabled || loop?.start !== this.s.loop?.start || loop?.end !== this.s.loop?.end;
    if (!changed) return;
    const t = this.currentTime;
    this.patch({ loop, loopEnabled: enabled && !!loop });
    if (this.s.playing) void this.play(t);
  }

  private effectiveLoop(): LoopRegion | null {
    return this.s.loopEnabled ? this.s.loop : null;
  }

  private stopActive(): void {
    if (this.active) this.active.stop();
    this.active = null;
  }

  private ensureOut(): GainNode {
    if (!this.out) {
      const ctx = getAudioContext();
      this.out = ctx.createGain();
      this.out.connect(ctx.destination);
    }
    return this.out;
  }

  private getBufferBackend(): BufferBackend {
    if (!this.bufferBackend) {
      this.bufferBackend = new BufferBackend(getAudioContext(), this.buffer!, this.ensureOut(), () => this.handleEnded());
    }
    return this.bufferBackend;
  }

  private getMediaBackend(): MediaBackend | null {
    if (this.mediaFailed || !this.url) return null;
    if (!this.mediaBackend) {
      try {
        this.mediaBackend = new MediaBackend(getAudioContext(), this.url, this.ensureOut(), () => this.handleEnded());
      } catch {
        this.mediaFailed = true;
        return null;
      }
    }
    return this.mediaBackend;
  }

  private handleEnded(): void {
    this.active = null;
    this.pausedAt = this.duration;
    this.patch({ playing: false });
  }

  private patch(p: Partial<EngineState>): void {
    this.s = { ...this.s, ...p };
    this.listeners.forEach((fn) => fn(this.s));
  }
}

/** App-wide transport. */
export const player = new PlaybackEngine();
