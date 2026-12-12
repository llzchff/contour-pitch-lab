import { MIDI_MAX, MIDI_MIN } from './geometry';

/** Visible window: time edges (s) and pitch edges (fractional MIDI, lo = bottom, hi = top). */
export interface View {
  t0: number;
  t1: number;
  lo: number;
  hi: number;
}

export const MAX_PX_PER_SECOND = 2400;
export const MIN_SPAN_SECONDS = 0.25;
export const MIN_PX_PER_SEMITONE = 5;
export const MAX_PX_PER_SEMITONE = 56;
const PITCH_FLOOR = MIDI_MIN - 0.5;
const PITCH_CEIL = MIDI_MAX + 0.5;
/** Smoothing time constant for animated zoom/scroll. */
const TAU = 0.065;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Owns the roll's viewport. Animated changes move a *target*; `step()` eases
 * the *current* view towards it by interpolating the window edges, which keeps
 * the zoom anchor (cursor) perfectly fixed during the animation. Direct
 * manipulation (drag panning, follow-scroll) moves both at once.
 */
export class ViewportController {
  current: View = { t0: 0, t1: 10, lo: 52, hi: 80 };
  target: View = { ...this.current };
  width = 1;
  height = 1;
  duration = 10;
  /** Increments whenever `current` changes — renderers compare it per frame. */
  version = 0;
  private lastStep = 0;

  get pxPerSecond(): number {
    return this.width / (this.current.t1 - this.current.t0);
  }
  get pxPerSemitone(): number {
    return this.height / (this.current.hi - this.current.lo);
  }
  get animating(): boolean {
    const a = this.current;
    const b = this.target;
    return a.t0 !== b.t0 || a.t1 !== b.t1 || a.lo !== b.lo || a.hi !== b.hi;
  }

  timeToX(t: number): number {
    return ((t - this.current.t0) / (this.current.t1 - this.current.t0)) * this.width;
  }
  xToTime(x: number): number {
    return this.current.t0 + (x / this.width) * (this.current.t1 - this.current.t0);
  }
  midiToY(m: number): number {
    return ((this.current.hi - m) / (this.current.hi - this.current.lo)) * this.height;
  }
  yToMidi(y: number): number {
    return this.current.hi - (y / this.height) * (this.current.hi - this.current.lo);
  }

  /** Resize keeps the zoom level (px/s, px/semitone) and the top-left anchor. */
  setSize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    const first = this.width <= 1;
    const pps = first ? null : this.pxPerSecond;
    const ppst = first ? null : this.pxPerSemitone;
    this.width = width;
    this.height = height;
    const remap = (v: View): View =>
      pps && ppst ? { t0: v.t0, t1: v.t0 + width / pps, hi: v.hi, lo: v.hi - height / ppst } : v;
    this.current = this.clampView(remap(this.current));
    this.target = this.clampView(remap(this.target));
    this.bump();
  }

  setDuration(seconds: number): void {
    this.duration = Math.max(0.01, seconds);
    this.current = this.clampView(this.current);
    this.target = this.clampView(this.target);
    this.bump();
  }

  // ── navigation ────────────────────────────────────────────────────────────

  /** factor > 1 zooms in, anchored at screen x. */
  zoomTime(factor: number, anchorX = this.width / 2): void {
    const v = this.target;
    const span = v.t1 - v.t0;
    const f = clamp(anchorX / this.width, 0, 1);
    const anchorT = v.t0 + f * span;
    const next = this.clampTimeSpan(span / factor);
    const t0 = anchorT - f * next;
    this.target = this.clampView({ ...v, t0, t1: t0 + next });
  }

  /** factor > 1 zooms in, anchored at screen y. */
  zoomPitch(factor: number, anchorY = this.height / 2): void {
    const v = this.target;
    const span = v.hi - v.lo;
    const f = clamp(anchorY / this.height, 0, 1);
    const anchorM = v.hi - f * span;
    const next = this.clampPitchSpan(span / factor);
    const hi = anchorM + f * next;
    this.target = this.clampView({ ...v, hi, lo: hi - next });
  }

  /** Immediate drag-pan by screen pixels (content follows the pointer). */
  panPixels(dx: number, dy: number): void {
    const dt = -dx / this.pxPerSecond;
    const dm = dy / this.pxPerSemitone;
    const shift = (v: View): View => ({ t0: v.t0 + dt, t1: v.t1 + dt, lo: v.lo + dm, hi: v.hi + dm });
    this.target = this.clampView(shift(this.target));
    this.commit(this.clampView(shift(this.current)));
  }

  /** Animated scroll by a time delta / semitone delta (wheel). */
  scrollBy(dt: number, dm = 0): void {
    const v = this.target;
    this.target = this.clampView({ t0: v.t0 + dt, t1: v.t1 + dt, lo: v.lo + dm, hi: v.hi + dm });
  }

  setTimeWindow(t0: number, t1: number, animate = true): void {
    const span = this.clampTimeSpan(t1 - t0);
    const mid = (t0 + t1) / 2;
    const v = this.clampView({ ...this.target, t0: mid - span / 2, t1: mid + span / 2 });
    this.target = v;
    if (!animate) this.snapTime();
  }

  setPitchWindow(lo: number, hi: number, animate = true): void {
    const span = this.clampPitchSpan(hi - lo);
    const mid = (lo + hi) / 2;
    this.target = this.clampView({ ...this.target, lo: mid - span / 2, hi: mid + span / 2 });
    if (!animate) this.snapPitch();
  }

  /** Immediately place the left edge at t0 keeping the span (follow-scroll). */
  scrollTimeTo(t0: number): void {
    const span = this.current.t1 - this.current.t0;
    const tspan = this.target.t1 - this.target.t0;
    this.target = this.clampView({ ...this.target, t0, t1: t0 + tspan });
    this.commit(this.clampView({ ...this.current, t0, t1: t0 + span }));
  }

  /** Immediately shift both current and target in time (follow-scroll during an animation). */
  shiftTime(dt: number): void {
    const shift = (v: View): View => this.clampView({ ...v, t0: v.t0 + dt, t1: v.t1 + dt });
    this.target = shift(this.target);
    this.commit(shift(this.current));
  }

  /** Advance the easing animation. Returns true if the view changed. */
  step(now = performance.now()): boolean {
    const dt = this.lastStep ? Math.min(0.1, (now - this.lastStep) / 1000) : 1 / 60;
    this.lastStep = now;
    if (!this.animating) return false;
    const a = 1 - Math.exp(-dt / TAU);
    const c = this.current;
    const t = this.target;
    const lerp = (x: number, y: number) => x + (y - x) * a;
    const next: View = { t0: lerp(c.t0, t.t0), t1: lerp(c.t1, t.t1), lo: lerp(c.lo, t.lo), hi: lerp(c.hi, t.hi) };
    const tEps = (t.t1 - t.t0) * 1e-4;
    const pEps = 1e-3;
    if (Math.abs(next.t0 - t.t0) < tEps && Math.abs(next.t1 - t.t1) < tEps) {
      next.t0 = t.t0;
      next.t1 = t.t1;
    }
    if (Math.abs(next.lo - t.lo) < pEps && Math.abs(next.hi - t.hi) < pEps) {
      next.lo = t.lo;
      next.hi = t.hi;
    }
    return this.commit(next);
  }

  // ── constraints ───────────────────────────────────────────────────────────

  private clampTimeSpan(span: number): number {
    const min = Math.max(MIN_SPAN_SECONDS, this.width / MAX_PX_PER_SECOND);
    return clamp(span, Math.min(min, this.duration), Math.max(min, this.duration));
  }

  private clampPitchSpan(span: number): number {
    const max = Math.min(this.height / MIN_PX_PER_SEMITONE, PITCH_CEIL - PITCH_FLOOR);
    return clamp(span, Math.min(max, this.height / MAX_PX_PER_SEMITONE), max);
  }

  private clampView(v: View): View {
    const span = this.clampTimeSpan(v.t1 - v.t0);
    const t0 = clamp(v.t0, 0, Math.max(0, this.duration - span));
    const pspan = this.clampPitchSpan(v.hi - v.lo);
    const lo = clamp(v.lo, PITCH_FLOOR, PITCH_CEIL - pspan);
    return { t0, t1: t0 + span, lo, hi: lo + pspan };
  }

  private snapTime(): void {
    this.commit({ ...this.current, t0: this.target.t0, t1: this.target.t1 });
  }
  private snapPitch(): void {
    this.commit({ ...this.current, lo: this.target.lo, hi: this.target.hi });
  }
  /** Replace `current`; bumps the version only if something actually moved. */
  private commit(v: View): boolean {
    const c = this.current;
    if (v.t0 === c.t0 && v.t1 === c.t1 && v.lo === c.lo && v.hi === c.hi) return false;
    this.current = v;
    this.version++;
    return true;
  }
  private bump(): void {
    this.version++;
  }
}

/** The roll's shared viewport (also read by the minimap). */
export const viewport = new ViewportController();
