import { previewSynth } from '../audio/previewSynth';
import { formatCents, isBlackKey, midiToNoteName } from '../dsp/pitch';
import { BLACK_KEY_FRACTION, whiteKeyExtent } from '../roll/geometry';
import { C, MONO, SANS } from '../roll/palette';
import type { MicPitchEngine, PitchSample } from './micPitch';

/**
 * Live pitch monitor. Every animation frame it samples the mic engine and draws:
 *
 *   • note rows with a piano keyboard on the left and note names on the right
 *   • a scrolling trail of the last N seconds (crimson above the vocal ceiling)
 *   • THE PITCH LINE: a horizontal line across the whole screen at the sung
 *     pitch, with its exact values (note, cents, Hz) riding on it, and a guide
 *     to the nearest semitone showing how far off you are
 *
 * The big readout, cents meter, level meter and session stats are DOM
 * elements written directly from here, so React never re-renders per frame.
 */

export type LiveResponse = 'fast' | 'smooth' | 'steady';
/** Time constant of the pitch line's smoothing, seconds. */
export const RESPONSE_TAU: Record<LiveResponse, number> = { fast: 0.025, smooth: 0.06, steady: 0.14 };

export interface LiveRenderSettings {
  response: LiveResponse;
  trailSeconds: number;
  follow: boolean;
  ceiling: number;
}

export interface LiveOverlay {
  note: HTMLElement;
  cents: HTMLElement;
  hz: HTMLElement;
  state: HTMLElement;
  needle: HTMLElement;
  meter: HTMLElement;
  level: HTMLElement;
  above: HTMLElement;
  statRange: HTMLElement;
  statTune: HTMLElement;
  statTime: HTMLElement;
}

export const KEYS_W = 66;
const AXIS_W = 44;
const TIME_H = 22;
const NOW_FRACTION = 0.68;
/** After the voice stops, the line stays (fading) this long. */
const HOLD_SECONDS = 1.4;
const CAP = 8192;
const MIN_SPAN = 12;
const MAX_SPAN = 48;
/** Within this many cents of a semitone counts as in tune. */
export const IN_TUNE_CENTS = 15;
/** Semitones past the shown note before the readout switches to the next one. */
const NOTE_HYSTERESIS = 0.62;

const GREEN = '#34D399';
const AMBER = '#F59E0B';
const RED = '#F43F5E';
const centsColor = (c: number) => (Math.abs(c) <= 10 ? GREEN : Math.abs(c) <= 25 ? AMBER : RED);

export class LivePitchRenderer {
  settings: LiveRenderSettings = { response: 'smooth', trailSeconds: 10, follow: true, ceiling: 68 };
  /** Called when a pan turns auto-follow off. */
  onFollowChange: ((follow: boolean) => void) | null = null;

  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private raf = 0;
  private lastT = 0;

  // History ring: time and (median) pitch of every sampled frame.
  private readonly ht = new Float64Array(CAP);
  private readonly hm = new Float32Array(CAP);
  private head = 0;
  private count = 0;

  // The pitch line.
  private disp = Number.NaN;
  /** Note the readout names: switches only 62 ¢ past the current one (hysteresis), so glides and boundary wobbles don't flicker. */
  private note = Number.NaN;
  private lastVoiced = Number.NEGATIVE_INFINITY;
  private lastSample: PitchSample | null = null;

  // Visible pitch window.
  private center = 62;
  private targetCenter = 62;
  private span = 24;

  // Session stats.
  private voicedTime = 0;
  private inTuneTime = 0;
  private low = Number.POSITIVE_INFINITY;
  private high = Number.NEGATIVE_INFINITY;
  private runNote = Number.NaN;
  private runStart = 0;
  private lastStats = 0;

  private heldKey: number | null = null;
  private drag: { y: number; center: number } | null = null;
  private readonly cleanup: (() => void)[] = [];
  private shown: Record<string, string> = {};

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly overlay: LiveOverlay,
    private readonly engine: MicPitchEngine,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.attach();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    if (this.heldKey !== null) previewSynth.noteOff(this.heldKey);
  }

  resize(w: number, h: number): void {
    this.dpr = window.devicePixelRatio || 1;
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  setSettings(s: Partial<LiveRenderSettings>): void {
    const ceilingChanged = s.ceiling !== undefined && s.ceiling !== this.settings.ceiling;
    this.settings = { ...this.settings, ...s };
    if (ceilingChanged && !Number.isFinite(this.disp) && this.count === 0) this.center = this.targetCenter = this.settings.ceiling - 6;
  }

  /** Clears the trail and the session stats. */
  clear(): void {
    this.count = 0;
    this.voicedTime = this.inTuneTime = 0;
    this.low = Number.POSITIVE_INFINITY;
    this.high = Number.NEGATIVE_INFINITY;
    this.runNote = Number.NaN;
    this.lastStats = 0;
  }

  /** Centres the view on the last couple of seconds of singing and turns follow on. */
  recenter(): void {
    const now = this.lastT;
    const vals: number[] = [];
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - 1 - k + CAP) % CAP;
      if (now - this.ht[i] > 3) break;
      if (Number.isFinite(this.hm[i])) vals.push(this.hm[i]);
    }
    vals.sort((a, b) => a - b);
    this.center = this.targetCenter = vals.length ? vals[vals.length >> 1] : Number.isFinite(this.disp) ? this.disp : this.settings.ceiling - 6;
    if (!this.settings.follow) this.onFollowChange?.(true);
  }

  zoom(factor: number, anchorMidi = this.center): void {
    const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, this.span * factor));
    this.center = anchorMidi + (this.center - anchorMidi) * (span / this.span);
    this.targetCenter = this.center;
    this.span = span;
  }

  /** Current visible range [bottom, top] in MIDI, for tests and the UI. */
  get range(): [number, number] {
    return [this.center - this.span / 2, this.center + this.span / 2];
  }

  /** The pitch the line shows (NaN when hidden), for tests. */
  get linePitch(): number {
    return this.lineAlpha(this.lastT) > 0 ? this.disp : Number.NaN;
  }

  // ── geometry ────────────────────────────────────────────────────────────

  private get plot() {
    return { x0: KEYS_W, x1: this.w - AXIS_W, y0: 0, y1: this.h - TIME_H };
  }

  private yOf(m: number): number {
    const { y0, y1 } = this.plot;
    return y0 + (this.center + this.span / 2 - m) * ((y1 - y0) / this.span);
  }

  private midiAt(y: number): number {
    const { y0, y1 } = this.plot;
    return this.center + this.span / 2 - ((y - y0) * this.span) / (y1 - y0);
  }

  private lineAlpha(t: number): number {
    if (!Number.isFinite(this.disp)) return 0;
    const since = t - this.lastVoiced;
    if (since <= 0.12) return 1;
    if (since >= HOLD_SECONDS) return 0;
    return 0.85 * (1 - (since - 0.12) / (HOLD_SECONDS - 0.12)) + 0.15;
  }

  // ── interaction: keys play a reference tone, wheel zooms, drag pans ─────────

  private attach(): void {
    const c = this.canvas;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      const p = local(e);
      if (p.x < KEYS_W) {
        const m = Math.round(this.midiAt(p.y));
        this.heldKey = m;
        previewSynth.noteOn(m);
      } else {
        this.drag = { y: p.y, center: this.center };
      }
      c.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!this.drag) return;
      const { y0, y1 } = this.plot;
      const dy = local(e).y - this.drag.y;
      if (Math.abs(dy) > 3 && this.settings.follow) this.onFollowChange?.(false);
      this.center = this.targetCenter = this.drag.center + (dy * this.span) / (y1 - y0);
    };
    const up = () => {
      if (this.heldKey !== null) previewSynth.noteOff(this.heldKey);
      this.heldKey = null;
      this.drag = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.0015), this.midiAt(local(e).y));
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    this.cleanup.push(() => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
      c.removeEventListener('wheel', wheel);
    });
  }

  // ── per frame ───────────────────────────────────────────────────────────

  private readonly frame = (ms: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const t = ms / 1000;
    const dt = this.lastT ? Math.min(0.1, Math.max(0, t - this.lastT)) : 0;
    this.lastT = t;

    let s: PitchSample | null = null;
    if (this.engine.active) {
      s = this.engine.sample(t);
      this.ht[this.head] = t;
      this.hm[this.head] = s.midi;
      this.head = (this.head + 1) % CAP;
      this.count = Math.min(CAP, this.count + 1);
      this.trackStats(s, dt);
    }
    this.lastSample = s;

    if (s && Number.isFinite(s.midi)) {
      if (!Number.isFinite(this.disp) || t - this.lastVoiced > 0.25) this.disp = s.midi; // a new phrase starts where it is
      else {
        // Big jumps (a new note) settle almost at once; small wobbles get the chosen response.
        const tau = Math.abs(s.midi - this.disp) > 1.5 ? 0.012 : RESPONSE_TAU[this.settings.response];
        this.disp += (s.midi - this.disp) * (1 - Math.exp(-dt / tau));
      }
      this.lastVoiced = t;
    }

    if (this.lineAlpha(t) > 0) {
      if (!Number.isFinite(this.note) || Math.abs(this.disp - this.note) > NOTE_HYSTERESIS) this.note = Math.round(this.disp);
    } else this.note = Number.NaN;

    // Auto-follow: keep the line comfortably inside the window.
    if (this.settings.follow && this.lineAlpha(t) > 0) {
      const margin = Math.min(3, this.span * 0.15);
      if (this.disp > this.center + this.span / 2 - margin || this.disp < this.center - this.span / 2 + margin) this.targetCenter = this.disp;
    }
    this.center += (this.targetCenter - this.center) * (1 - Math.exp(-dt / 0.22));

    if (this.w > 1) this.draw(t);
    this.writeOverlay(s, t);
  };

  private trackStats(s: PitchSample, dt: number): void {
    if (!Number.isFinite(s.midi)) {
      this.runNote = Number.NaN;
      return;
    }
    this.voicedTime += dt;
    const n = Math.round(s.midi);
    if (Math.abs(s.midi - n) * 100 <= IN_TUNE_CENTS) this.inTuneTime += dt;
    if (n !== this.runNote) {
      this.runNote = n;
      this.runStart = s.t;
    } else if (s.t - this.runStart >= 0.15) {
      this.low = Math.min(this.low, n);
      this.high = Math.max(this.high, n);
    }
  }

  // ── drawing ─────────────────────────────────────────────────────────────

  private draw(t: number): void {
    const { ctx, w, h } = this;
    const P = this.plot;
    const { ceiling, trailSeconds } = this.settings;
    const rowH = (P.y1 - P.y0) / this.span;
    const nowX = P.x0 + (P.x1 - P.x0) * NOW_FRACTION;
    const alpha = this.lineAlpha(t);
    const lineY = this.yOf(this.disp);
    const hair = 1 / this.dpr;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, w, h);

    // Rows.
    ctx.fillStyle = C.rowWhite;
    ctx.fillRect(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    const nLo = Math.floor(this.center - this.span / 2) - 1;
    const nHi = Math.ceil(this.center + this.span / 2) + 1;
    for (let n = nLo; n <= nHi; n++) {
      const top = this.yOf(n + 0.5);
      if (top > P.y1 || top + rowH < P.y0) continue;
      if (isBlackKey(n)) {
        ctx.fillStyle = C.rowBlack;
        ctx.fillRect(P.x0, top, P.x1 - P.x0, rowH);
      }
      ctx.fillStyle = n % 12 === 0 ? C.octaveLine : C.rowLine;
      ctx.fillRect(P.x0, top + rowH - (n % 12 === 0 ? 1 : 0), P.x1 - P.x0, n % 12 === 0 ? 1 : hair);
    }

    // Highlight the row being sung.
    if (alpha > 0) {
      const n = this.note;
      ctx.fillStyle = `rgba(56,189,248,${0.07 * alpha})`;
      ctx.fillRect(P.x0, this.yOf(n + 0.5), P.x1 - P.x0, rowH);
    }

    // Seconds grid scrolls with time.
    const pxPerSec = (nowX - P.x0) / trailSeconds;
    for (let k = 0; k <= trailSeconds; k++) {
      const x = nowX - k * pxPerSec;
      ctx.fillStyle = k === 0 ? 'rgba(56,189,248,0.35)' : C.gridMinor;
      ctx.fillRect(x, P.y0, k === 0 ? 1 : hair, P.y1 - P.y0);
    }

    // Vocal ceiling.
    const ceilY = this.yOf(ceiling + 0.5);
    if (ceilY > P.y0) {
      ctx.fillStyle = C.alertZone;
      ctx.fillRect(P.x0, P.y0, P.x1 - P.x0, Math.min(P.y1, ceilY) - P.y0);
      if (ceilY < P.y1) {
        ctx.strokeStyle = C.alertLine;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(P.x0, ceilY);
        ctx.lineTo(P.x1, ceilY);
        ctx.stroke();
        ctx.setLineDash([]);
        // Right end of the line: the readout card covers the left side.
        const label = `CEILING ${midiToNoteName(ceiling)}`;
        ctx.font = `650 10px ${MONO}`;
        this.pill(P.x1 - ctx.measureText(label).width - 22, ceilY, label, `650 10px ${MONO}`, RED, 'rgba(11,13,18,0.92)', 'rgba(244,63,94,0.6)');
      }
    }

    // Trail.
    ctx.save();
    ctx.beginPath();
    ctx.rect(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    ctx.clip();
    const trail = new Path2D();
    let pen = false;
    let prevT = 0;
    for (let k = Math.min(this.count, CAP) - 1; k >= 0; k--) {
      const i = (this.head - 1 - k + CAP) % CAP;
      const age = t - this.ht[i];
      if (age > trailSeconds + 0.05) continue;
      const m = this.hm[i];
      if (!Number.isFinite(m) || (pen && this.ht[i] - prevT > 0.08)) {
        pen = false;
        if (!Number.isFinite(m)) continue;
      }
      const x = nowX - age * pxPerSec;
      const y = this.yOf(m);
      if (pen) trail.lineTo(x, y);
      else trail.moveTo(x, y);
      pen = true;
      prevT = this.ht[i];
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const strokeTrail = (color: string, glow: string) => {
      ctx.strokeStyle = glow;
      ctx.lineWidth = 6;
      ctx.stroke(trail);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.stroke(trail);
    };
    strokeTrail(C.contour, C.contourGlow);
    if (ceilY > P.y0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(P.x0, P.y0, P.x1 - P.x0, ceilY - P.y0);
      ctx.clip();
      strokeTrail(RED, 'rgba(244,63,94,0.25)');
      ctx.restore();
    }

    // The pitch line, its target guide and its value label.
    if (alpha > 0) {
      const above = this.note > ceiling;
      const color = above ? RED : C.contour;
      const target = this.note;
      const cents = (this.disp - target) * 100;
      const ty = this.yOf(target);
      // Gap to the nearest semitone, coloured by how far off it is.
      ctx.globalAlpha = alpha;
      ctx.fillStyle = centsColor(cents);
      ctx.globalAlpha = 0.22 * alpha;
      ctx.fillRect(nowX, Math.min(ty, lineY), P.x1 - nowX, Math.max(1, Math.abs(lineY - ty)));
      ctx.globalAlpha = 0.7 * alpha;
      ctx.fillStyle = '#E7EAF2';
      ctx.fillRect(nowX, ty - 0.5, P.x1 - nowX, 1);
      ctx.globalAlpha = alpha;

      const voiced = t - this.lastVoiced <= 0.12;
      ctx.strokeStyle = above ? 'rgba(244,63,94,0.3)' : 'rgba(56,189,248,0.28)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(P.x0, lineY);
      ctx.lineTo(P.x1, lineY);
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      if (!voiced) ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(P.x0, lineY);
      ctx.lineTo(P.x1, lineY);
      ctx.stroke();
      ctx.setLineDash([]);

      // "Now" point.
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(nowX, lineY, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0B0D12';
      ctx.lineWidth = 2;
      ctx.stroke();

      this.valueLabel(nowX + 18, lineY, target, cents, above, P);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    this.drawKeyboard(P, rowH, alpha);
    this.drawAxis(P, rowH);
    this.drawTimeBand(P, nowX, pxPerSec);
  }

  /** The values riding on the pitch line: note, cents and Hz. */
  private valueLabel(x: number, y: number, note: number, cents: number, above: boolean, P: { y0: number; y1: number; x1: number }): void {
    const { ctx } = this;
    const name = midiToNoteName(note);
    const c = formatCents(cents);
    const hz = `${(this.engine.a4 * 2 ** ((this.disp - 69) / 12)).toFixed(1)} Hz`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `700 22px ${SANS}`;
    const wName = ctx.measureText(name).width;
    ctx.font = `650 15px ${MONO}`;
    const wC = ctx.measureText(c).width;
    ctx.font = `500 13px ${MONO}`;
    const wHz = ctx.measureText(hz).width;
    const pad = 12;
    const wTot = pad + wName + 10 + wC + 12 + wHz + pad;
    const hTot = 40;
    const bx = Math.min(x, P.x1 - wTot - 8);
    const by = Math.min(P.y1 - hTot - 4, Math.max(P.y0 + 4, y - hTot / 2));
    ctx.beginPath();
    ctx.roundRect(bx, by, wTot, hTot, 10);
    ctx.fillStyle = 'rgba(19,23,34,0.94)';
    ctx.fill();
    ctx.strokeStyle = above ? 'rgba(244,63,94,0.7)' : 'rgba(56,189,248,0.6)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const cy = by + hTot / 2 + 0.5;
    let cx = bx + pad;
    ctx.font = `700 22px ${SANS}`;
    ctx.fillStyle = above ? RED : '#F3F5FA';
    ctx.fillText(name, cx, cy);
    cx += wName + 10;
    ctx.font = `650 15px ${MONO}`;
    ctx.fillStyle = centsColor(cents);
    ctx.fillText(c, cx, cy);
    cx += wC + 12;
    ctx.font = `500 13px ${MONO}`;
    ctx.fillStyle = '#A9B1C3';
    ctx.fillText(hz, cx, cy);
  }

  private pill(x: number, y: number, text: string, font: string, fg: string, bg: string, border: string): void {
    const { ctx } = this;
    ctx.font = font;
    const w = ctx.measureText(text).width + 14;
    ctx.beginPath();
    ctx.roundRect(x, y - 9, w, 18, 9);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, x + 7, y + 0.5);
  }

  private drawKeyboard(P: { y0: number; y1: number }, rowH: number, alpha: number): void {
    const { ctx } = this;
    const hair = 1 / this.dpr;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, P.y0, KEYS_W, P.y1 - P.y0);
    ctx.clip();
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, P.y0, KEYS_W, P.y1 - P.y0);
    const white = ctx.createLinearGradient(0, 0, KEYS_W, 0);
    white.addColorStop(0, '#9EA5B4');
    white.addColorStop(0.18, '#C3C8D3');
    white.addColorStop(1, '#D6DAE2');
    const black = ctx.createLinearGradient(0, 0, KEYS_W * BLACK_KEY_FRACTION, 0);
    black.addColorStop(0, '#0C0F15');
    black.addColorStop(0.85, '#1F2431');
    black.addColorStop(1, '#2A3040');
    const lit = alpha > 0 ? this.note : null;
    const lo = Math.floor(this.center - this.span / 2) - 2;
    const hi = Math.ceil(this.center + this.span / 2) + 2;
    ctx.font = `600 ${Math.min(10.5, Math.max(8, rowH * 0.6))}px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let c = 12 * Math.floor(lo / 12); c <= hi; c += 12) {
      for (const pc of [0, 2, 4, 5, 7, 9, 11]) {
        const m = c + pc;
        const [bot, top] = whiteKeyExtent(m);
        const yTop = this.yOf(top);
        const yBot = this.yOf(bot);
        if (yBot < P.y0 || yTop > P.y1) continue;
        ctx.fillStyle = m === lit || m === this.heldKey ? '#7DD3FC' : white;
        ctx.fillRect(0, yTop, KEYS_W, yBot - yTop);
        ctx.fillStyle = 'rgba(11,13,18,0.55)';
        ctx.fillRect(0, yBot - hair, KEYS_W, hair);
        if (pc === 0 || m === lit) {
          ctx.fillStyle = m === lit ? '#0B0D12' : '#3A4150';
          ctx.fillText(midiToNoteName(m), KEYS_W - 5, (yTop + yBot) / 2 + 0.5);
        }
      }
    }
    for (let m = lo; m <= hi; m++) {
      if (!isBlackKey(m)) continue;
      const yTop = this.yOf(m + 0.5);
      ctx.fillStyle = m === lit || m === this.heldKey ? '#38BDF8' : black;
      ctx.beginPath();
      ctx.roundRect(0, yTop + 0.5, KEYS_W * BLACK_KEY_FRACTION, rowH - 1, [0, 2, 2, 0]);
      ctx.fill();
      if (m === lit) {
        ctx.fillStyle = '#0B0D12';
        ctx.textAlign = 'right';
        ctx.fillText(midiToNoteName(m), KEYS_W * BLACK_KEY_FRACTION - 4, yTop + rowH / 2 + 0.5);
      }
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(KEYS_W - 1, P.y0, 1, P.y1 - P.y0);
    ctx.restore();
  }

  /** Note names down the right edge, so a value can be read on both sides of the line. */
  private drawAxis(P: { x1: number; y0: number; y1: number }, rowH: number): void {
    const { ctx, w } = this;
    ctx.fillStyle = '#0F1219';
    ctx.fillRect(P.x1, P.y0, w - P.x1, P.y1 - P.y0);
    ctx.fillStyle = C.line;
    ctx.fillRect(P.x1, P.y0, 1, P.y1 - P.y0);
    const every = rowH >= 13 ? 1 : rowH >= 7 ? 2 : 12;
    ctx.font = `500 ${Math.min(11, Math.max(8.5, rowH * 0.6))}px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lit = this.lineAlpha(this.lastT) > 0 ? this.note : null;
    for (let n = Math.floor(this.center - this.span / 2); n <= Math.ceil(this.center + this.span / 2); n++) {
      const y = this.yOf(n);
      if (y < P.y0 + 6 || y > P.y1 - 6) continue;
      const show = n === lit || (every === 1 ? true : every === 2 ? !isBlackKey(n) : n % 12 === 0);
      if (!show) continue;
      ctx.fillStyle = n === lit ? '#7DD3FC' : n % 12 === 0 ? '#C9CFDA' : isBlackKey(n) ? '#4A5266' : '#7D869A';
      ctx.fillText(midiToNoteName(n), P.x1 + 7, y + 0.5);
    }
  }

  private drawTimeBand(P: { x0: number; x1: number; y1: number }, nowX: number, pxPerSec: number): void {
    const { ctx, w, h } = this;
    ctx.fillStyle = '#0F1219';
    ctx.fillRect(0, P.y1, w, h - P.y1);
    ctx.fillStyle = C.line;
    ctx.fillRect(0, P.y1, w, 1);
    ctx.font = `500 10.5px ${MONO}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const step = this.settings.trailSeconds > 10 ? 5 : this.settings.trailSeconds > 5 ? 2 : 1;
    for (let k = step; k <= this.settings.trailSeconds; k += step) {
      const x = nowX - k * pxPerSec;
      if (x < P.x0 + 14) break;
      ctx.fillStyle = C.ink3;
      ctx.fillText(`−${k}s`, x, P.y1 + 11.5);
    }
    ctx.fillStyle = C.contour;
    ctx.fillText('now', nowX, P.y1 + 11.5);
  }

  // ── DOM readout ─────────────────────────────────────────────────────────

  private set(key: keyof LiveOverlay, text: string): void {
    if (this.shown[key] === text) return;
    this.shown[key] = text;
    this.overlay[key].textContent = text;
  }

  private writeOverlay(s: PitchSample | null, t: number): void {
    const o = this.overlay;
    const alpha = this.lineAlpha(t);
    const voiced = t - this.lastVoiced <= 0.12;
    if (alpha > 0) {
      const n = this.note;
      const cents = (this.disp - n) * 100;
      this.set('note', midiToNoteName(n));
      this.set('cents', formatCents(cents));
      this.set('hz', `${(this.engine.a4 * 2 ** ((this.disp - 69) / 12)).toFixed(1)} Hz`);
      o.cents.style.color = centsColor(cents);
      o.needle.style.transform = `translateX(${(Math.max(-50, Math.min(50, cents)) / 50) * (o.meter.clientWidth / 2)}px)`;
      o.needle.style.background = centsColor(cents);
      o.note.style.opacity = voiced ? '1' : '0.55';
      o.above.style.display = n > this.settings.ceiling ? '' : 'none';
    } else {
      this.set('note', '—');
      this.set('cents', '');
      this.set('hz', '');
      o.needle.style.transform = 'translateX(0px)';
      o.needle.style.background = '#4A5266';
      o.note.style.opacity = '0.4';
      o.above.style.display = 'none';
    }
    this.set('state', !this.engine.active ? 'Microphone off' : voiced ? 'Listening' : 'Listening · sing a note');
    const db = s?.db ?? Number.NEGATIVE_INFINITY;
    const level = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 70) / 64)) : 0;
    o.level.style.transform = `scaleX(${level})`;
    o.level.style.background = db > -6 ? RED : db > this.engine.gateDb ? GREEN : '#4A5266';

    if (t - this.lastStats > 0.25) {
      this.lastStats = t;
      this.set('statRange', Number.isFinite(this.low) ? `${midiToNoteName(this.low)}–${midiToNoteName(this.high)}` : '—');
      this.set('statTune', this.voicedTime > 0.5 ? `${Math.round((100 * this.inTuneTime) / this.voicedTime)}%` : '—');
      const secs = Math.round(this.voicedTime);
      this.set('statTime', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    }
  }

  /** Latest sample (for tests). */
  get sample(): PitchSample | null {
    return this.lastSample;
  }
}
