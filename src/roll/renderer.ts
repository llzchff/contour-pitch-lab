import { player } from '../audio/playback/engine';
import type { LoopRegion } from '../audio/playback/loopMath';
import { previewSynth } from '../audio/previewSynth';
import { solfegeName } from '../dsp/key';
import { formatCents, isBlackKey, midiToHz, midiToNoteName } from '../dsp/pitch';
import { frameIndexAt } from '../dsp/pitchTrack';
import type { DisplayModel } from '../editing/model';
import { midiToNoteName as noteName } from '../dsp/pitch';
import type { NoteBlock } from '../types/audio';
import { BLACK_KEY_FRACTION, KEYBOARD_WIDTH, RULER_HEIGHT, formatRulerTime, rulerSteps, visibleNoteRange, voicedRange, whiteKeyExtent } from './geometry';
import type { ViewportController } from './viewport';
import { C, MONO } from './palette';

export type LabelMode = 'note' | 'solfege' | 'midi';

export interface RollData {
  /** Edited + transposed notes and contour. */
  model: DisplayModel | null;
  /** Selected note ids. */
  selected: ReadonlySet<string>;
  ceiling: number;
  labelMode: LabelMode;
  /** Pitch class of movable "Do". */
  doPc: number;
  showContour: boolean;
  /** Horizontal line across the roll at the sung pitch under the playhead. */
  showPitchLine: boolean;
  follow: boolean;
  loop: LoopRegion | null;
  loopEnabled: boolean;
}

/** Canvas layers. */
export interface RollCanvases {
  /** Layer 1: grid + quantized note blocks (opaque). */
  notes: HTMLCanvasElement;
  /** Layer 2: continuous F0 contour + note labels (transparent). */
  contour: HTMLCanvasElement;
  /** Narrow strip at the left edge with labels of notes that began off-screen. */
  sticky: HTMLCanvasElement;
  ruler: HTMLCanvasElement;
  keyboard: HTMLCanvasElement;
}

/** Fast-changing marks are plain DOM elements moved by compositor transforms. */
export interface RollOverlay {
  loop: HTMLElement;
  hoverRow: HTMLElement;
  hoverLine: HTMLElement;
  outline: HTMLElement;
  playhead: HTMLElement;
  dot: HTMLElement;
  rulerCap: HTMLElement;
  /** Draggable vocal-ceiling handle (line hit zone + label pill). */
  ceiling: HTMLElement;
  ceilingLabel: HTMLElement;
  /** Pitch line at the playhead: the full-width line, a short semitone guide, and its value label. */
  pitchLine: HTMLElement;
  pitchBand: HTMLElement;
  pitchTarget: HTMLElement;
  pitchLabel: HTMLElement;
  pitchNote: HTMLElement;
  pitchCents: HTMLElement;
  pitchHz: HTMLElement;
  pitchTag: HTMLElement;
}

export interface Hover {
  x: number;
  y: number;
  time: number;
  midi: number;
  note: NoteBlock | null;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Screen mapping in device pixels with the view origin rounded to a whole
 * device pixel. Content positions then change by exact integers when the view
 * scrolls, so compositor-shifted and freshly drawn pixels line up exactly.
 */
interface Mapping {
  /** device px per second / per semitone */
  dps: number;
  dpm: number;
  /** device-px origins: round(t0·dps) and round(hi·dpm) */
  r0: number;
  r1: number;
  dpr: number;
  w: number;
  h: number;
}

/** Width of the sticky-label strip at the left edge. */
const STICKY_STRIP = 96;
/** Layers are drawn this many view-widths wider than the view and scrolled with CSS transforms. */
const OVERSCAN = 1;
const DASH = 9;


/**
 * Imperative 60 fps renderer for the piano roll.
 *
 * The two canvas layers (grid + notes, contour + labels) are rendered
 * OVERSCAN view-widths wider than the viewport and scrolled horizontally with
 * a compositor transform, so follow-mode scrolling and horizontal panning
 * cost no canvas work until the view runs off the pre-rendered area. Zoom
 * animations repaint only the visible slice; the rest is filled in once the
 * animation settles. Playhead, loop band and hover marks are DOM elements
 * moved with transforms, so plain playback doesn't touch a canvas at all.
 */
export class RollRenderer {
  hover: Hover | null = null;
  draftLoop: LoopRegion | null = null;
  hoverKey: number | null = null;
  /** Per-frame JS cost (ms) for the last ~4 s, plus how often layers were repainted. */
  stats = { drawMs: [] as number[], frames: 0, layerPaints: 0, partialPaints: 0, transformOnly: 0 };

  private data: RollData = {
    model: null,
    selected: new Set(),
    ceiling: 68,
    labelMode: 'note',
    doPc: 0,
    showContour: true,
    showPitchLine: true,
    follow: true,
    loop: null,
    loopEnabled: false,
  };
  /** Pitch line: last voiced value (held briefly across breaths while playing) and the hysteretic note name. */
  private pitchHold = { midi: Number.NaN, wall: 0 };
  private pitchNote = Number.NaN;
  private pitchText: Record<string, string> = {};
  private raf = 0;
  private dpr = 1;
  private layersDirty = true;
  /** Mapping of the pre-rendered layer canvases (origin r0 = canvas left edge). */
  private cv: (Mapping & { viewW: number; valid0: number; valid1: number }) | null = null;
  /** Current view mapping. */
  private m: Mapping = { dps: 1, dpm: 1, r0: 0, r1: 0, dpr: 1, w: 1, h: 1 };
  private lastR0 = 0;
  private scrollDir = 1;
  private layerShift = '';
  private lastVersion = -1;
  /** Called after the view moved or the data changed (the interaction refreshes its hover readout). */
  onViewOrDataChange: (() => void) | null = null;
  private rulerKey = '';
  private keyboardKey = '';
  private overlayCache = new Map<HTMLElement, string>();
  private pendingFit: { time: boolean; pitch: boolean } | null = null;
  private textWidth = new Map<string, number>();
  private ctx: Record<keyof RollCanvases, CanvasRenderingContext2D>;

  constructor(
    private readonly canvases: RollCanvases,
    private readonly overlay: RollOverlay,
    private readonly vp: ViewportController,
  ) {
    const get = (c: HTMLCanvasElement, alpha = true) => c.getContext('2d', { alpha })!;
    this.ctx = {
      notes: get(canvases.notes, false),
      contour: get(canvases.contour),
      sticky: get(canvases.sticky),
      ruler: get(canvases.ruler, false),
      keyboard: get(canvases.keyboard, false),
    };
    document.fonts?.ready.then(() => this.invalidate());
  }

  setData(patch: Partial<RollData>): void {
    const prev = this.data;
    this.data = { ...prev, ...patch };
    if (patch.model !== undefined && patch.model?.doc.result !== prev.model?.doc.result) this.textWidth.clear();
    this.invalidate();
  }

  get dataSnapshot(): RollData {
    return this.data;
  }

  /** Repaint everything on the next frame. */
  invalidate(): void {
    this.layersDirty = true;
    this.rulerKey = this.keyboardKey = '';
  }

  /** Fit time and/or pitch once the canvas has a size. */
  requestFit(req: { time: boolean; pitch: boolean }): void {
    this.pendingFit = req;
  }

  resize(width: number, height: number): void {
    this.vp.setSize(width, height);
    this.invalidate();
  }

  start(): void {
    const loop = (now: number) => {
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
  }

  /** Fit the vertical window to the sung range (p1–p99 of the contour, padded). */
  fitPitch(animate = true): void {
    const r = this.data.model ? voicedRange(this.data.model.midi) : null;
    let [lo, hi] = r ?? [55, 74];
    lo -= 2.5;
    hi += 2.5;
    if (hi - lo < 14) {
      const mid = (lo + hi) / 2;
      lo = mid - 7;
      hi = mid + 7;
    }
    this.vp.setPitchWindow(lo, hi, animate);
  }

  // ── frame ─────────────────────────────────────────────────────────────────

  private frame(now: number): void {
    const t0 = performance.now();
    const vp = this.vp;
    if (vp.width <= 1 || vp.height <= 1) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.invalidate();
    }

    if (this.pendingFit) {
      const { time, pitch } = this.pendingFit;
      this.pendingFit = null;
      if (time) vp.setTimeWindow(0, Math.min(vp.duration, 15), false);
      if (pitch) this.fitPitch(false);
    }

    const time = player.currentTime;
    this.applyFollow(time, player.isPlaying);
    vp.step(now);

    const incomplete = !!this.cv && !vp.animating && (this.cv.valid0 > 0 || this.cv.valid1 < this.cv.w * this.cv.dpr);
    if (vp.version !== this.lastVersion || this.layersDirty || incomplete) {
      const changed = vp.version !== this.lastVersion || this.layersDirty;
      this.lastVersion = vp.version;
      this.m = this.computeMapping();
      this.paintLayers();
      if (changed) this.onViewOrDataChange?.();
    }

    const loop = this.draftLoop ?? this.data.loop;
    const sung = this.sungMidiAt(time);
    this.updateOverlay(time, sung, loop);
    this.updatePitchLine(time, sung, player.isPlaying);

    const loopKey = loop ? `${loop.start}-${loop.end}-${this.data.loopEnabled}-${!!this.draftLoop}` : '';
    const rKey = `${vp.version}|${loopKey}|${this.hover?.x ?? ''}|${this.dpr}`;
    if (rKey !== this.rulerKey) {
      this.rulerKey = rKey;
      this.drawRuler(loop);
    }
    const active = sung === null ? null : Math.round(sung);
    const held = previewSynth.held;
    const kKey = `${vp.current.lo}|${vp.current.hi}|${vp.height}|${active}|${held.join(',')}|${this.hoverKey}|${this.dpr}`;
    if (kKey !== this.keyboardKey) {
      this.keyboardKey = kKey;
      this.drawKeyboard(active, new Set(held));
    }

    this.stats.frames++;
    this.stats.drawMs.push(performance.now() - t0);
    if (this.stats.drawMs.length > 240) this.stats.drawMs.shift();
  }

  /**
   * Follow mode: keep the playhead centred while playing (shifting by whole
   * device pixels so the pre-rendered layers shift crisply); jump when it leaves the view;
   * if an enabled loop fits on screen, park the view on the loop instead.
   */
  private applyFollow(time: number, playing: boolean): void {
    if (!this.data.follow || !playing) return;
    const vp = this.vp;
    const v = vp.target;
    const span = v.t1 - v.t0;
    const loop = this.data.loopEnabled ? this.data.loop : null;
    if (loop && loop.end - loop.start <= span * 0.92) {
      if (loop.start < v.t0 || loop.end > v.t1) {
        const mid = (loop.start + loop.end) / 2;
        vp.setTimeWindow(mid - span / 2, mid + span / 2);
      }
      return;
    }
    if (time < v.t0 || time > v.t1) {
      vp.setTimeWindow(time - span * 0.25, time + span * 0.75);
      return;
    }
    const c = vp.current;
    const devPerSecond = (vp.width / (c.t1 - c.t0)) * this.dpr;
    const centre = c.t0 + (c.t1 - c.t0) * 0.5;
    const dev = Math.floor((time - centre) * devPerSecond);
    if (dev > 0) vp.shiftTime(dev / devPerSecond);
  }

  private sungMidiAt(time: number): number | null {
    const md = this.data.model;
    if (!md) return null;
    const m = md.midi[frameIndexAt(md.track, time)];
    return Number.isFinite(m) ? m : null;
  }

  // ── mapping ───────────────────────────────────────────────────────────────

  private computeMapping(): Mapping {
    const vp = this.vp;
    const v = vp.current;
    const dpr = this.dpr;
    let dps = (vp.width / (v.t1 - v.t0)) * dpr;
    let dpm = (vp.height / (v.hi - v.lo)) * dpr;
    const d = this.cv;
    // Reuse the previous scale bit-for-bit when it only differs by float noise.
    if (d && d.dpr === dpr && d.viewW === vp.width && d.h === vp.height) {
      if (Math.abs(d.dps - dps) <= dps * 1e-9) dps = d.dps;
      if (Math.abs(d.dpm - dpm) <= dpm * 1e-9) dpm = d.dpm;
    }
    return { dps, dpm, r0: Math.round(v.t0 * dps), r1: Math.round(v.hi * dpm), dpr, w: vp.width, h: vp.height };
  }

  private x(t: number): number {
    return (t * this.m.dps - this.m.r0) / this.m.dpr;
  }
  private y(midi: number): number {
    return (this.m.r1 - midi * this.m.dpm) / this.m.dpr;
  }
  private tAt(x: number): number {
    return (x * this.m.dpr + this.m.r0) / this.m.dps;
  }
  private midiAt(y: number): number {
    return (this.m.r1 - y * this.m.dpr) / this.m.dpm;
  }
  private get ppst(): number {
    return this.m.dpm / this.m.dpr;
  }
  private get pps(): number {
    return this.m.dps / this.m.dpr;
  }

  // ── layer painting (overscanned canvases + compositor scrolling) ───────────

  private paintLayers(): void {
    const view = this.m;
    const dpr = view.dpr;
    const wDev = view.w * dpr;
    const extraDev = Math.round(view.w * OVERSCAN) * dpr;
    const WDev = wDev + extraDev;
    if (view.r0 !== this.lastR0) this.scrollDir = view.r0 > this.lastR0 ? 1 : -1;
    this.lastR0 = view.r0;

    const c = this.cv;
    const sameScale =
      !!c && c.dps === view.dps && c.dpm === view.dpm && c.r1 === view.r1 && c.dpr === dpr && c.h === view.h && c.viewW === view.w;
    const inCanvas = sameScale && view.r0 >= c!.r0 && view.r0 + wDev <= c!.r0 + WDev;
    const animating = this.vp.animating;
    const fullyValid = inCanvas && c!.valid0 <= 0 && c!.valid1 >= WDev;
    const visibleValid = inCanvas && view.r0 - c!.r0 >= c!.valid0 && view.r0 - c!.r0 + wDev <= c!.valid1;

    if (!this.layersDirty && visibleValid && (animating || fullyValid)) {
      this.stats.transformOnly++;
    } else {
      // Keep the canvas origin if the view still lies on it; otherwise re-anchor
      // with most of the overscan ahead of the scroll direction.
      const r0c = inCanvas ? c!.r0 : view.r0 - (this.scrollDir >= 0 ? Math.round(extraDev * 0.08) : Math.round(extraDev * 0.92));
      const W = WDev / dpr;
      const canvasMap: Mapping = { ...view, r0: r0c, w: W };
      this.cv = { ...canvasMap, viewW: view.w, valid0: 0, valid1: WDev };
      this.withMapping(canvasMap, () => {
        if (animating) {
          // Mid-zoom: paint just the visible slice; the rest fills in when it settles.
          const x0 = (view.r0 - r0c) / dpr;
          const r = { x0, y0: 0, x1: x0 + view.w, y1: view.h };
          this.drawNotes(r, false);
          this.drawContour(r, false);
          this.cv!.valid0 = view.r0 - r0c;
          this.cv!.valid1 = view.r0 - r0c + wDev;
          this.stats.partialPaints++;
        } else {
          const all = { x0: 0, y0: 0, x1: W, y1: view.h };
          this.drawNotes(all, true);
          this.drawContour(all, true);
          this.stats.layerPaints++;
        }
      });
      this.layersDirty = false;
    }

    // Position the pre-rendered layers under the viewport (whole device pixels).
    const shift = `translate3d(${(this.cv!.r0 - view.r0) / dpr}px,0,0)`;
    if (shift !== this.layerShift) {
      this.layerShift = shift;
      this.canvases.notes.style.transform = shift;
      this.canvases.contour.style.transform = shift;
    }
    this.drawSticky();
  }

  /** Run drawing code against another mapping (the overscanned canvas). */
  private withMapping(map: Mapping, fn: () => void): void {
    const prev = this.m;
    this.m = map;
    try {
      fn();
    } finally {
      this.m = prev;
    }
  }

  private clipTo(ctx: CanvasRenderingContext2D, r: Rect): void {
    const d = this.dpr;
    const x0 = Math.floor(r.x0 * d) / d;
    const y0 = Math.floor(r.y0 * d) / d;
    const x1 = Math.ceil(r.x1 * d) / d;
    const y1 = Math.ceil(r.y1 * d) / d;
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
  }

  // ── canvas helpers ─────────────────────────────────────────────────────────

  private fit(key: keyof RollCanvases, w: number, h: number): CanvasRenderingContext2D {
    const canvas = this.canvases[key];
    const W = Math.max(1, Math.round(w * this.dpr));
    const H = Math.max(1, Math.round(h * this.dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = this.ctx[key];
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    return ctx;
  }

  private snap(v: number): number {
    return Math.round(v * this.dpr) / this.dpr;
  }

  private measure(ctx: CanvasRenderingContext2D, text: string, font: string): number {
    const k = `${font}|${text}`;
    let w = this.textWidth.get(k);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      this.textWidth.set(k, w);
    }
    return w;
  }

  private label(n: NoteBlock): string {
    switch (this.data.labelMode) {
      case 'midi':
        return String(n.midiNote);
      case 'solfege':
        return solfegeName(n.midiNote, this.data.doPc);
      default:
        return n.noteName;
    }
  }

  private fillFor(above: boolean, selected: boolean): string {
    if (selected) return above ? C.alertSel : C.noteSel;
    return above ? C.alertFill : C.noteFill;
  }

  private blockHeight(): number {
    const ppst = this.ppst;
    return Math.max(3, ppst > 18 ? ppst - 4 : ppst - 2);
  }

  // ── layer 1: grid + notes ─────────────────────────────────────────────────

  private drawNotes(r: Rect, full: boolean): void {
    const { w, h } = this.m;
    const ctx = this.fit('notes', w, h);
    ctx.save();
    if (!full) this.clipTo(ctx, r);
    const ppst = this.ppst;
    const hair = 1 / this.dpr;
    const tA = this.tAt(r.x0 - 4);
    const tB = this.tAt(r.x1 + 4);
    const rw = r.x1 - r.x0 + 2;
    const rx = r.x0 - 1;

    ctx.fillStyle = C.rowWhite;
    ctx.fillRect(rx, r.y0 - 1, rw, r.y1 - r.y0 + 2);

    const nLo = Math.floor(this.midiAt(r.y1) - 0.5);
    const nHi = Math.ceil(this.midiAt(r.y0) + 0.5);
    for (let n = nLo; n <= nHi; n++) {
      const top = this.y(n + 0.5);
      const bottom = this.y(n - 0.5);
      if (isBlackKey(n)) {
        ctx.fillStyle = C.rowBlack;
        ctx.fillRect(rx, this.snap(top), rw, this.snap(bottom) - this.snap(top));
      }
      if (n % 12 === 0) {
        ctx.fillStyle = C.octaveLine;
        ctx.fillRect(rx, this.snap(bottom) - hair, rw, Math.max(hair, 1));
      } else if (ppst >= 9) {
        ctx.fillStyle = C.rowLine;
        ctx.fillRect(rx, this.snap(bottom), rw, hair);
      }
    }

    const { major, minor } = rulerSteps(this.pps);
    for (let k = Math.ceil(tA / minor); k * minor <= tB; k++) {
      const t = k * minor;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.fillStyle = isMajor ? C.gridMajor : C.gridMinor;
      ctx.fillRect(this.snap(this.x(t)), r.y0 - 1, hair, r.y1 - r.y0 + 2);
    }

    const ceilY = this.y(this.data.ceiling + 0.5);
    if (ceilY > 0) {
      ctx.fillStyle = C.alertZone;
      ctx.fillRect(rx, 0, rw, Math.min(h, ceilY));
      if (ceilY < h) {
        // Dashes anchored to time 0 so repaints line up with what is already on screen.
        const origin = this.x(0);
        const start = origin + Math.floor((r.x0 - origin) / DASH) * DASH - DASH;
        ctx.strokeStyle = C.alertLine;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, DASH - 5]);
        ctx.beginPath();
        const y = this.snap(ceilY) + 0.5 / this.dpr;
        ctx.moveTo(start, y);
        ctx.lineTo(r.x1 + DASH, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    const md = this.data.model;
    if (md) {
      const notes = md.notes;
      const sel = this.data.selected;
      const [a, b] = visibleNoteRange(notes, tA, tB);
      const blockH = this.blockHeight();
      for (let i = a; i < b; i++) {
        const n = notes[i];
        const x0 = this.x(n.startTime) + 0.5;
        const x1 = this.x(n.endTime) - 0.5;
        const bw = Math.max(1.5, x1 - x0);
        const y = this.y(n.midiNote) - blockH / 2;
        if (y > r.y1 || y + blockH < r.y0) continue;
        const above = n.midiNote > this.data.ceiling;
        const selected = sel.has(n.id);
        const radius = Math.min(3.5, blockH / 2, bw / 2);
        ctx.beginPath();
        ctx.roundRect(x0, y, bw, blockH, radius);
        ctx.fillStyle = this.fillFor(above, selected);
        ctx.fill();
        if (selected) {
          ctx.strokeStyle = C.selBorder;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(x0 + 1, y + 1, Math.max(0.5, bw - 2), Math.max(0.5, blockH - 2), Math.max(0, radius - 1));
          ctx.stroke();
        } else if (bw > 3 && blockH > 4) {
          ctx.strokeStyle = above ? C.alertBorder : C.noteBorder;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(x0 + 0.5, y + 0.5, bw - 1, blockH - 1, Math.max(0, radius - 0.5));
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // ── layer 2: contour + labels ─────────────────────────────────────────────

  private drawContour(r: Rect, full: boolean): void {
    const ctx = this.fit('contour', this.m.w, this.m.h);
    ctx.save();
    if (!full) this.clipTo(ctx, r);
    ctx.clearRect(r.x0 - 1, r.y0 - 1, r.x1 - r.x0 + 2, r.y1 - r.y0 + 2);
    const md = this.data.model;
    if (md && this.data.showContour) this.strokeContour(ctx, md, r);
    this.drawLabels(ctx, r);
    ctx.restore();
  }

  private strokeContour(ctx: CanvasRenderingContext2D, md: DisplayModel, r: Rect): void {
    const { length, hopSeconds } = md.track;
    const midi = md.midi;
    const i0 = Math.max(0, Math.floor(this.tAt(r.x0 - 8) / hopSeconds) - 2);
    const i1 = Math.min(length - 1, Math.ceil(this.tAt(r.x1 + 8) / hopSeconds) + 2);
    const dpr = this.dpr;
    const framesPerDevPx = 1 / (hopSeconds * this.pps * dpr);
    const path = new Path2D();

    if (framesPerDevPx <= 1.5) {
      let pen = false;
      for (let i = i0; i <= i1; i++) {
        const m = midi[i];
        if (!Number.isFinite(m)) {
          pen = false;
          continue;
        }
        const x = this.x(i * hopSeconds);
        const y = this.y(m);
        if (pen) path.lineTo(x, y);
        else path.moveTo(x, y);
        pen = true;
      }
    } else {
      // Dense view: one min/max pair per *device* pixel column, keyed to absolute
      // time so the columns stay identical across repaints and scrolls.
      const devPerSecond = this.m.dps;
      const originDev = -this.m.r0;
      let col = Number.NaN;
      let mn = 0;
      let mx = 0;
      let pen = false;
      let voiced = false;
      const flush = () => {
        if (!voiced) {
          pen = false;
          return;
        }
        const x = (col + originDev) / dpr;
        if (pen) path.lineTo(x, this.y(mx));
        else path.moveTo(x, this.y(mx));
        path.lineTo(x, this.y(mn) + 0.01);
        pen = true;
      };
      for (let i = i0; i <= i1; i++) {
        const c = Math.floor(i * hopSeconds * devPerSecond + 1e-6);
        if (c !== col) {
          if (!Number.isNaN(col)) flush();
          col = c;
          voiced = false;
        }
        const m = midi[i];
        if (!Number.isFinite(m)) continue;
        if (!voiced) {
          mn = mx = m;
          voiced = true;
        } else {
          if (m < mn) mn = m;
          if (m > mx) mx = m;
        }
      }
      if (!Number.isNaN(col)) flush();
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.contourGlow;
    ctx.lineWidth = 4.5;
    ctx.stroke(path);
    ctx.strokeStyle = C.contour;
    ctx.lineWidth = 1.6;
    ctx.stroke(path);
  }

  /**
   * Labels sit on the contour layer *above* the curve, on a pill matching the
   * block colour, so they stay legible where the pitch line crosses them.
   * (Labels of notes that started off-screen are pinned by drawSticky.)
   */
  private drawLabels(ctx: CanvasRenderingContext2D, r: Rect): void {
    const md = this.data.model;
    const blockH = this.blockHeight();
    if (!md || blockH < 10) return;
    const fontPx = Math.round(Math.min(12, Math.max(9, blockH * 0.55)));
    const font = `650 ${fontPx}px ${MONO}`;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const sel = this.data.selected;
    const [a, b] = visibleNoteRange(md.notes, this.tAt(r.x0 - 120), this.tAt(r.x1 + 4));
    const ph = Math.min(blockH - 4, fontPx + 4);
    for (let i = a; i < b; i++) {
      const n = md.notes[i];
      const x0 = this.x(n.startTime) + 0.5;
      const x1 = this.x(n.endTime) - 0.5;
      const text = this.label(n);
      const tw = this.measure(ctx, text, font);
      const lx = x0 + 3;
      if (lx + tw + 5 < r.x0 || lx > r.x1) continue;
      if (x1 - lx < tw + 7) continue;
      const cy = this.y(n.midiNote);
      if (cy + ph < r.y0 || cy - ph > r.y1) continue;
      const above = n.midiNote > this.data.ceiling;
      ctx.fillStyle = this.fillFor(above, sel.has(n.id));
      ctx.beginPath();
      ctx.roundRect(lx, cy - ph / 2, tw + 5, ph, 2);
      ctx.fill();
      ctx.fillStyle = above ? C.alertText : C.noteText;
      ctx.fillText(text, lx + 2.5, cy + 0.5);
    }
  }

  /** Pins labels of notes that began left of the view to the left edge. */
  private drawSticky(): void {
    const h = this.m.h;
    const ctx = this.fit('sticky', STICKY_STRIP, h);
    ctx.clearRect(0, 0, STICKY_STRIP, h);
    const md = this.data.model;
    const blockH = this.blockHeight();
    if (!md || blockH < 10) return;
    const fontPx = Math.round(Math.min(12, Math.max(9, blockH * 0.55)));
    const font = `650 ${fontPx}px ${MONO}`;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const ph = Math.min(blockH - 4, fontPx + 4);
    const t0 = this.tAt(0);
    const [a, b] = visibleNoteRange(md.notes, t0, t0);
    for (let i = a; i < b; i++) {
      const n = md.notes[i];
      const x0 = this.x(n.startTime) + 0.5;
      const x1 = this.x(n.endTime) - 0.5;
      if (x0 >= 0) continue;
      const text = this.label(n);
      const tw = this.measure(ctx, text, font);
      if (x1 - 3 < tw + 7) continue;
      const cy = this.y(n.midiNote);
      const above = n.midiNote > this.data.ceiling;
      ctx.fillStyle = this.fillFor(above, this.data.selected.has(n.id));
      ctx.beginPath();
      ctx.roundRect(0, cy - ph / 2, 3 + tw + 5, ph, [0, 2, 2, 0]);
      ctx.fill();
      ctx.fillStyle = above ? C.alertText : C.noteText;
      ctx.fillText(text, 5.5, cy + 0.5);
    }
  }

  // ── DOM overlay ───────────────────────────────────────────────────────────

  private setEl(el: HTMLElement, visible: boolean, css: string): void {
    const sig = visible ? css : 'hidden';
    if (this.overlayCache.get(el) === sig) return;
    this.overlayCache.set(el, sig);
    if (!visible) {
      el.style.display = 'none';
      return;
    }
    el.style.cssText = `display:block;${css}`;
  }

  private updateOverlay(time: number, sung: number | null, loop: LoopRegion | null): void {
    const vp = this.vp;
    const o = this.overlay;
    const w = vp.width;
    const px = (v: number) => `${this.snap(v)}px`;

    if (loop) {
      const xa = Math.max(-2, this.x(loop.start));
      const xb = Math.min(w + 2, this.x(loop.end));
      const on = this.data.loopEnabled || !!this.draftLoop;
      this.setEl(
        o.loop,
        xb > 0 && xa < w,
        `transform:translateX(${px(xa)});width:${px(Math.max(1, xb - xa))};` +
          (on
            ? 'background:rgba(56,189,248,0.07);border-color:rgba(56,189,248,0.5)'
            : 'background:rgba(255,255,255,0.025);border-color:rgba(255,255,255,0.12)'),
      );
    } else this.setEl(o.loop, false, '');

    const hv = this.hover;
    if (hv && hv.midi > -50) {
      const row = Math.round(hv.midi);
      this.setEl(o.hoverRow, true, `transform:translateY(${px(this.y(row + 0.5))});height:${px(this.ppst)}`);
    } else this.setEl(o.hoverRow, false, '');
    this.setEl(o.hoverLine, !!hv, hv ? `transform:translateX(${px(hv.x)})` : '');
    if (hv?.note) {
      const n = hv.note;
      const bh = this.blockHeight();
      const x0 = this.x(n.startTime);
      const bw = Math.max(1.5, this.x(n.endTime) - x0);
      this.setEl(
        o.outline,
        true,
        `transform:translate(${px(x0 - 1)},${px(this.y(n.midiNote) - bh / 2 - 1)});width:${px(bw + 2)};height:${px(bh + 2)}`,
      );
    } else this.setEl(o.outline, false, '');

    const x = this.x(time);
    const inView = x >= -3 && x <= w + 3;
    this.setEl(o.playhead, inView, `transform:translateX(${px(x)})`);
    this.setEl(o.rulerCap, inView, `transform:translateX(${px(x)})`);
    this.setEl(o.dot, inView && sung !== null, sung !== null ? `transform:translate(${px(x)},${px(this.y(sung))})` : '');

    // Ceiling handle: follows the line; pinned to the edge (with an arrow) when off-screen.
    const cy = this.y(this.data.ceiling + 0.5);
    const h = vp.height;
    const pinned = cy < 8 ? '↑' : cy > h - 8 ? '↓' : '';
    this.setEl(o.ceiling, this.data.model !== null, `transform:translateY(${px(Math.min(h - 8, Math.max(8, cy)))})`);
    const text = `${pinned ? pinned + ' ' : ''}Ceiling ${noteName(this.data.ceiling)}`;
    if (o.ceilingLabel.textContent !== text) o.ceilingLabel.textContent = text;
  }

  // ── pitch line ────────────────────────────────────────────────────────────

  private setText(el: HTMLElement, key: string, text: string): void {
    if (this.pitchText[key] === text) return;
    this.pitchText[key] = text;
    el.textContent = text;
  }

  /**
   * A horizontal line across the roll at the sung pitch under the playhead,
   * with its values (note, cents, Hz) riding on it beside the playhead, and a
   * short guide to the nearest semitone just behind it. While playing, the
   * line holds (dashed) for a moment through breaths instead of flickering out.
   */
  private updatePitchLine(time: number, sung: number | null, playing: boolean): void {
    const o = this.overlay;
    const vp = this.vp;
    const hide = () => {
      this.pitchNote = Number.NaN;
      for (const el of [o.pitchLine, o.pitchBand, o.pitchTarget, o.pitchLabel]) this.setEl(el, false, '');
    };
    if (!this.data.showPitchLine || !this.data.model) return hide();
    const wall = performance.now() / 1000;
    let m: number;
    let holding = false;
    if (sung !== null) {
      m = sung;
      this.pitchHold = { midi: sung, wall };
    } else if (playing && Number.isFinite(this.pitchHold.midi) && wall - this.pitchHold.wall < 0.4) {
      m = this.pitchHold.midi;
      holding = true;
    } else return hide();

    if (!Number.isFinite(this.pitchNote) || Math.abs(m - this.pitchNote) > 0.62) this.pitchNote = Math.round(m);
    const note = this.pitchNote;
    const cents = (m - note) * 100;
    const above = note > this.data.ceiling;
    const w = vp.width;
    const h = vp.height;
    const x = this.x(time);
    const y = this.y(m);
    const px = (v: number) => `${this.snap(v)}px`;
    const color = above ? '#F43F5E' : '#38BDF8';
    const glow = above ? 'rgba(244,63,94,0.28)' : 'rgba(56,189,248,0.26)';
    const tone = Math.abs(cents) <= 10 ? '52,211,153' : Math.abs(cents) <= 25 ? '245,158,11' : '244,63,94';
    const onScreen = y >= 0 && y <= h;

    // Full strength around the playhead, fading to ~40 % toward the edges so it
    // doesn't strike through the labels of other notes on the same row.
    const fx = Math.max(0, Math.min(100, (x / Math.max(1, w)) * 100));
    const fade = `linear-gradient(to right, rgba(0,0,0,.4), #000 ${Math.max(0, fx - 12).toFixed(1)}%, #000 ${Math.min(100, fx + 12).toFixed(1)}%, rgba(0,0,0,.4))`;
    this.setEl(
      o.pitchLine,
      onScreen,
      `transform:translateY(${px(y)});border-top:2px ${holding ? 'dashed' : 'solid'} ${color};box-shadow:0 0 0 2.5px ${glow};opacity:${holding ? 0.6 : 1};-webkit-mask-image:${fade};mask-image:${fade}`,
    );
    // Short guide behind the playhead: the nearest semitone and the gap to it.
    const ty = this.y(note);
    const gx = Math.max(0, x - 90);
    const gw = Math.max(0, Math.min(w, x) - gx);
    const showGuide = onScreen && gw > 4 && !holding;
    this.setEl(o.pitchTarget, showGuide, `transform:translate(${px(gx)},${px(ty)});width:${px(gw)}`);
    this.setEl(
      o.pitchBand,
      showGuide,
      `transform:translate(${px(gx)},${px(Math.min(y, ty))});width:${px(gw)};height:${px(Math.max(1, Math.abs(y - ty)))};background:rgba(${tone},0.3)`,
    );

    this.setText(o.pitchNote, 'note', noteName(note));
    this.setText(o.pitchCents, 'cents', formatCents(cents));
    this.setText(o.pitchHz, 'hz', `${midiToHz(m).toFixed(1)} Hz`);
    const t = this.data.model.transpose;
    const tag = !onScreen ? (y < 0 ? '↑' : '↓') : t ? `${t > 0 ? '+' : '−'}${Math.abs(t)} st` : '';
    this.setText(o.pitchTag, 'tag', tag);
    o.pitchTag.style.display = tag ? '' : 'none';
    o.pitchCents.style.color = `rgb(${tone})`;
    o.pitchNote.style.color = above ? '#F43F5E' : '';
    // Beside the playhead, flipped to its left near the right edge, pinned to the top/bottom when off-screen.
    const lw = o.pitchLabel.offsetWidth || 170;
    const lh = o.pitchLabel.offsetHeight || 30;
    const lx = x + 16 + lw > w - 6 ? x - 16 - lw : x + 16;
    const ly = Math.min(h - lh - 4, Math.max(4, y - lh / 2));
    this.setEl(
      o.pitchLabel,
      x > -lw && x < w + lw,
      `transform:translate(${px(lx)},${px(ly)});border-color:${above ? 'rgba(244,63,94,0.7)' : 'rgba(56,189,248,0.6)'};opacity:${holding ? 0.7 : 1}`,
    );
  }

  // ── ruler ─────────────────────────────────────────────────────────────────

  private drawRuler(loop: LoopRegion | null): void {
    const vp = this.vp;
    const w = vp.width;
    const h = RULER_HEIGHT;
    const ctx = this.fit('ruler', w, h);
    const v = vp.current;
    ctx.fillStyle = C.panel;
    ctx.fillRect(0, 0, w, h);

    if (loop) {
      const xa = this.x(loop.start);
      const xb = this.x(loop.end);
      const enabled = this.data.loopEnabled || !!this.draftLoop;
      ctx.fillStyle = enabled ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(xa, 0, xb - xa, h);
      ctx.fillStyle = enabled ? '#38BDF8' : '#5A6378';
      ctx.fillRect(xa, 0, xb - xa, 4);
      ctx.beginPath();
      ctx.moveTo(xa, 0);
      ctx.lineTo(xa + 7, 0);
      ctx.lineTo(xa, 9);
      ctx.closePath();
      ctx.moveTo(xb, 0);
      ctx.lineTo(xb - 7, 0);
      ctx.lineTo(xb, 9);
      ctx.closePath();
      ctx.fill();
    }

    const { major, minor } = rulerSteps(this.pps);
    const hair = 1 / this.dpr;
    ctx.font = `500 10px ${MONO}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    for (let k = Math.ceil(v.t0 / minor); k * minor <= v.t1; k++) {
      const t = k * minor;
      const x = this.snap(this.x(t));
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.fillStyle = isMajor ? C.ink3 : 'rgba(128,138,162,0.45)';
      const th = isMajor ? 9 : 4;
      ctx.fillRect(x, h - th, isMajor ? 1 : hair, th);
      if (isMajor) {
        ctx.fillStyle = C.ink3;
        ctx.fillText(formatRulerTime(t, major), x + 4, h - 12);
      }
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(0, h - 1, w, 1);

    if (this.hover) {
      ctx.fillStyle = 'rgba(231,234,242,0.3)';
      ctx.fillRect(this.snap(this.hover.x), 0, hair, h);
    }
  }

  // ── keyboard ──────────────────────────────────────────────────────────────

  private drawKeyboard(active: number | null, held: Set<number>): void {
    const vp = this.vp;
    const w = KEYBOARD_WIDTH;
    const h = vp.height;
    const ctx = this.fit('keyboard', w, h);
    const v = vp.current;
    const hair = 1 / this.dpr;

    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, w, h);

    const white = ctx.createLinearGradient(0, 0, w, 0);
    white.addColorStop(0, '#9EA5B4');
    white.addColorStop(0.18, '#C3C8D3');
    white.addColorStop(1, '#D6DAE2');
    const black = ctx.createLinearGradient(0, 0, w * BLACK_KEY_FRACTION, 0);
    black.addColorStop(0, '#0C0F15');
    black.addColorStop(0.85, '#1F2431');
    black.addColorStop(1, '#2A3040');

    const lowC = 12 * Math.floor((v.lo - 1) / 12);
    const highC = 12 * Math.ceil((v.hi + 1) / 12);
    const fontPx = Math.min(10, Math.max(8, this.ppst * 0.75));
    ctx.font = `600 ${fontPx}px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const keyFill = (m: number, base: CanvasGradient | string, isBlack: boolean) => {
      if (held.has(m)) return '#F59E0B';
      if (m === active) return isBlack ? '#0EA5E9' : '#7DD3FC';
      if (m === this.hoverKey) return isBlack ? '#343B4D' : '#E6E9EF';
      return base;
    };

    for (let c = lowC; c <= highC; c += 12) {
      for (const pc of [0, 2, 4, 5, 7, 9, 11]) {
        const m = c + pc;
        if (m < 21 || m > 108) continue;
        const [bot, top] = whiteKeyExtent(m);
        const yTop = this.y(top);
        const yBot = this.y(bot);
        if (yBot < 0 || yTop > h) continue;
        ctx.fillStyle = keyFill(m, white, false);
        ctx.fillRect(0, yTop, w, yBot - yTop);
        ctx.fillStyle = 'rgba(11,13,18,0.55)';
        ctx.fillRect(0, this.snap(yBot) - hair, w, hair);
        if (pc === 0 && yBot - yTop >= 9) {
          ctx.fillStyle = m === active || held.has(m) ? '#0B0D12' : '#3A4150';
          ctx.fillText(midiToNoteName(m), w - 5, (yTop + yBot) / 2 + 0.5);
        }
      }
    }
    for (let m = Math.floor(v.lo); m <= Math.ceil(v.hi); m++) {
      if (!isBlackKey(m) || m < 21 || m > 108) continue;
      const yTop = this.y(m + 0.5);
      const kh = this.y(m - 0.5) - yTop;
      ctx.fillStyle = keyFill(m, black, true);
      ctx.beginPath();
      ctx.roundRect(0, yTop + 0.5, w * BLACK_KEY_FRACTION, kh - 1, [0, 2, 2, 0]);
      ctx.fill();
    }

    ctx.fillStyle = C.line;
    ctx.fillRect(w - 1, 0, 1, h);
  }
}
