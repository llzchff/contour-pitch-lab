import { solfegeName } from '../dsp/key';
import { isBlackKey, midiToHz, midiToNoteName } from '../dsp/pitch';
import { computeDiagnostics, type Diagnostics, type DisplayModel } from '../editing/model';
import { formatDuration } from '../lib/format';
import { BLACK_KEY_FRACTION, formatRulerTime, rulerSteps, visibleNoteRange, whiteKeyExtent } from '../roll/geometry';
import { C, MONO, SANS } from '../roll/palette';
import type { LabelMode } from '../roll/renderer';
import type { NoteBlock } from '../types/audio';

/**
 * Annotated piano-roll image: a song-range header, a time ruler, the piano
 * keyboard, note blocks with labels, the pitch contour and the vocal-ceiling
 * line, drawn into an offscreen high-DPI canvas and encoded as PNG.
 *
 * `paintRollImage` only needs a 2D context, so the export dialog draws its
 * live preview with exactly the same code at a smaller scale.
 */

export type ImageRange = 'all' | 'view' | 'loop';

export interface RollImageOptions {
  range: ImageRange;
  /** Image width in CSS pixels (before `scale`). */
  width: number;
  /** Pixel density: 1×, 2× or 3×. */
  scale: number;
  header: boolean;
  contour: boolean;
}

export const DEFAULT_IMAGE_OPTIONS: RollImageOptions = { range: 'all', width: 1920, scale: 2, header: true, contour: true };
export const IMAGE_WIDTHS = [1280, 1920, 2560, 3840] as const;
export const IMAGE_SCALES = [1, 2, 3] as const;
/** Keeps exports inside every browser's canvas limits (and memory). */
export const MAX_IMAGE_PIXELS = 48_000_000;
export const MAX_IMAGE_SIDE = 16_384;

export interface RollImageInput {
  model: DisplayModel;
  ceiling: number;
  labelMode: LabelMode;
  doPc: number;
  fileName: string;
  duration: number;
  /** Time window to draw (seconds). */
  t0: number;
  t1: number;
  exportedAt: Date;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RollImageLayout {
  /** CSS-pixel size. */
  width: number;
  height: number;
  /** Effective pixel density after the size limits. */
  scale: number;
  deviceWidth: number;
  deviceHeight: number;
  header: Box | null;
  ruler: Box;
  keys: Box;
  plot: Box;
  footer: Box;
  /** Lowest and highest MIDI rows drawn. */
  lo: number;
  hi: number;
  rowH: number;
  t0: number;
  t1: number;
  ceilingOffChart: 'above' | 'below' | null;
  diagnostics: Diagnostics;
}

const PAD = 28;
const HEADER_H = 154;
const RULER_H = 28;
const KEYS_W = 66;
const FOOTER_H = 40;

const INK = '#E7EAF2';
const INK2 = '#A9B1C3';
const OBSIDIAN = '#0B0D12';

/** Rows to draw: the sung range in the window, padded, with the ceiling pulled in when it is close. */
function pitchWindow(input: RollImageInput): { lo: number; hi: number; off: 'above' | 'below' | null } {
  const { model, t0, t1, ceiling } = input;
  let mn = Infinity;
  let mx = -Infinity;
  const [a, b] = visibleNoteRange(model.notes, t0, t1);
  for (let i = a; i < b; i++) {
    mn = Math.min(mn, model.notes[i].midiNote);
    mx = Math.max(mx, model.notes[i].midiNote);
  }
  const { hopSeconds, length } = model.track;
  const vals: number[] = [];
  for (let i = Math.max(0, Math.floor(t0 / hopSeconds)); i <= Math.min(length - 1, Math.ceil(t1 / hopSeconds)); i++) {
    if (Number.isFinite(model.midi[i])) vals.push(model.midi[i]);
  }
  if (vals.length) {
    vals.sort((p, q) => p - q);
    mn = Math.min(mn, vals[Math.floor(vals.length * 0.01)]);
    mx = Math.max(mx, vals[Math.floor((vals.length - 1) * 0.99)]);
  }
  if (!Number.isFinite(mn)) {
    mn = 57;
    mx = 72;
  }
  let lo = Math.floor(mn) - 2;
  let hi = Math.ceil(mx) + 2;
  if (hi - lo < 12) {
    const mid = (lo + hi) / 2;
    lo = Math.floor(mid - 6);
    hi = lo + 12;
  }
  // Show the ceiling line (the boundary above the ceiling row) when it is within reach.
  if (ceiling + 1 > hi && ceiling + 1 - hi <= 5) hi = ceiling + 1;
  if (ceiling < lo && lo - ceiling <= 5) lo = ceiling;
  lo = Math.max(12, lo);
  hi = Math.min(120, hi);
  const off = ceiling >= hi ? 'above' : ceiling < lo - 1 ? 'below' : null;
  return { lo, hi, off };
}

export function layoutRollImage(input: RollImageInput, opts: RollImageOptions): RollImageLayout {
  const width = Math.max(640, Math.round(opts.width));
  const { lo, hi, off } = pitchWindow(input);
  const rows = hi - lo + 1;
  const rowH = Math.max(14, Math.min(26, Math.round(620 / rows)));
  const headerH = opts.header ? HEADER_H : 0;
  const top = opts.header ? headerH : PAD * 0.6;
  const ruler = { x: PAD + KEYS_W, y: top, w: width - 2 * PAD - KEYS_W, h: RULER_H };
  const plot = { x: ruler.x, y: ruler.y + RULER_H, w: ruler.w, h: rows * rowH };
  const keys = { x: PAD, y: plot.y, w: KEYS_W, h: plot.h };
  const footer = { x: PAD, y: plot.y + plot.h + 6, w: width - 2 * PAD, h: FOOTER_H };
  const height = Math.round(footer.y + footer.h);

  let scale = Math.max(0.5, opts.scale);
  scale = Math.min(scale, Math.sqrt(MAX_IMAGE_PIXELS / (width * height)), MAX_IMAGE_SIDE / width, MAX_IMAGE_SIDE / height);
  scale = Math.max(0.5, Math.floor(scale * 4) / 4);

  return {
    width,
    height,
    scale,
    deviceWidth: Math.round(width * scale),
    deviceHeight: Math.round(height * scale),
    header: opts.header ? { x: PAD, y: 22, w: width - 2 * PAD, h: headerH - 22 } : null,
    ruler,
    keys,
    plot,
    footer,
    lo,
    hi,
    rowH,
    t0: input.t0,
    t1: input.t1,
    ceilingOffChart: off,
    diagnostics: computeDiagnostics(input.model.notes, input.ceiling),
  };
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function noteLabel(n: NoteBlock, mode: LabelMode, doPc: number): string {
  if (mode === 'midi') return String(n.midiNote);
  if (mode === 'solfege') return solfegeName(n.midiNote, doPc);
  return n.noteName;
}

function pill(ctx: Ctx2D, x: number, y: number, text: string, font: string, fg: string, bg: string, border: string): number {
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
  return w;
}

/** Paints the whole image in CSS-pixel units; `scale` maps them to device pixels. */
export function paintRollImage(ctx: Ctx2D, L: RollImageLayout, input: RollImageInput, opts: RollImageOptions, scale = L.scale): void {
  const { model, ceiling } = input;
  const hair = 1 / scale;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = OBSIDIAN;
  ctx.fillRect(0, 0, L.width, L.height);

  const { plot } = L;
  const pps = plot.w / Math.max(1e-6, L.t1 - L.t0);
  const x = (t: number) => plot.x + (t - L.t0) * pps;
  const y = (m: number) => plot.y + (L.hi + 0.5 - m) * L.rowH;

  if (L.header) paintHeader(ctx, L, input);

  // ── ruler ──
  const R = L.ruler;
  ctx.fillStyle = C.panel;
  ctx.beginPath();
  ctx.roundRect(R.x - KEYS_W, R.y, R.w + KEYS_W, R.h, [8, 8, 0, 0]);
  ctx.fill();
  const { major, minor } = rulerSteps(pps, 90);
  ctx.font = `500 10.5px ${MONO}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (let k = Math.ceil(L.t0 / minor); k * minor <= L.t1 + 1e-9; k++) {
    const t = k * minor;
    const xx = x(t);
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    const th = isMajor ? 9 : 4;
    ctx.fillStyle = isMajor ? C.ink3 : 'rgba(128,138,162,0.45)';
    ctx.fillRect(xx, R.y + R.h - th, isMajor ? 1 : hair, th);
    if (isMajor && xx + 40 < R.x + R.w) {
      ctx.fillStyle = C.ink3;
      ctx.fillText(formatRulerTime(t, major), xx + 4, R.y + R.h - 12);
    }
  }
  ctx.fillStyle = C.line;
  ctx.fillRect(R.x - KEYS_W, R.y + R.h - 1, R.w + KEYS_W, 1);

  // ── grid ──
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x, plot.y, plot.w, plot.h);
  ctx.clip();
  ctx.fillStyle = C.rowWhite;
  ctx.fillRect(plot.x, plot.y, plot.w, plot.h);
  for (let n = L.lo; n <= L.hi; n++) {
    const top = y(n + 0.5);
    if (isBlackKey(n)) {
      ctx.fillStyle = C.rowBlack;
      ctx.fillRect(plot.x, top, plot.w, L.rowH);
    }
    if (n % 12 === 0) {
      ctx.fillStyle = C.octaveLine;
      ctx.fillRect(plot.x, top + L.rowH - 1, plot.w, 1);
    } else {
      ctx.fillStyle = C.rowLine;
      ctx.fillRect(plot.x, top + L.rowH, plot.w, hair);
    }
  }
  for (let k = Math.ceil(L.t0 / minor); k * minor <= L.t1; k++) {
    const t = k * minor;
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ctx.fillStyle = isMajor ? C.gridMajor : C.gridMinor;
    ctx.fillRect(x(t), plot.y, hair, plot.h);
  }

  // ── vocal ceiling ──
  const ceilY = y(ceiling + 0.5);
  if (ceilY > plot.y) {
    ctx.fillStyle = C.alertZone;
    ctx.fillRect(plot.x, plot.y, plot.w, Math.min(plot.h, ceilY - plot.y));
    if (ceilY < plot.y + plot.h) {
      ctx.strokeStyle = C.alertLine;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(plot.x, ceilY);
      ctx.lineTo(plot.x + plot.w, ceilY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // ── notes ──
  const [a, b] = visibleNoteRange(model.notes, L.t0, L.t1);
  const blockH = Math.max(3, L.rowH > 18 ? L.rowH - 4 : L.rowH - 2);
  const fontPx = Math.round(Math.min(12.5, Math.max(9, blockH * 0.58)));
  for (let i = a; i < b; i++) {
    const n = model.notes[i];
    const x0 = x(n.startTime) + 0.5;
    const bw = Math.max(1.5, x(n.endTime) - 0.5 - x0);
    const top = y(n.midiNote) - blockH / 2;
    const above = n.midiNote > ceiling;
    const radius = Math.min(3.5, blockH / 2, bw / 2);
    ctx.beginPath();
    ctx.roundRect(x0, top, bw, blockH, radius);
    ctx.fillStyle = above ? C.alertFill : C.noteFill;
    ctx.fill();
    if (bw > 3) {
      ctx.strokeStyle = above ? C.alertBorder : C.noteBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, top + 0.5, bw - 1, blockH - 1, Math.max(0, radius - 0.5));
      ctx.stroke();
    }
  }

  // ── contour ──
  if (opts.contour) strokeContour(ctx, model, L, x, y, scale);

  // ── labels (above the contour, on a pill like the app) ──
  if (blockH >= 10) {
    const font = `650 ${fontPx}px ${MONO}`;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const ph = Math.min(blockH - 4, fontPx + 4);
    for (let i = a; i < b; i++) {
      const n = model.notes[i];
      const x0 = Math.max(plot.x, x(n.startTime) + 0.5);
      const x1 = x(n.endTime) - 0.5;
      const text = noteLabel(n, input.labelMode, input.doPc);
      const tw = ctx.measureText(text).width;
      if (x1 - (x0 + 3) < tw + 7) continue;
      const cy = y(n.midiNote);
      const above = n.midiNote > ceiling;
      ctx.fillStyle = above ? C.alertFill : C.noteFill;
      ctx.beginPath();
      ctx.roundRect(x0 + 3, cy - ph / 2, tw + 5, ph, 2);
      ctx.fill();
      ctx.fillStyle = above ? C.alertText : C.noteText;
      ctx.fillText(text, x0 + 5.5, cy + 0.5);
    }
  }

  // Ceiling label pill (or an off-chart marker).
  const ceilText = `CEILING ${midiToNoteName(ceiling)}`;
  const pillFont = `650 10px ${MONO}`;
  if (!L.ceilingOffChart) {
    pill(ctx, plot.x + 8, ceilY, ceilText, pillFont, '#F43F5E', 'rgba(11,13,18,0.92)', 'rgba(244,63,94,0.6)');
  } else {
    const yy = L.ceilingOffChart === 'above' ? plot.y + 14 : plot.y + plot.h - 14;
    pill(ctx, plot.x + 8, yy, `${L.ceilingOffChart === 'above' ? '↑' : '↓'} ${ceilText}`, pillFont, '#F43F5E', 'rgba(11,13,18,0.92)', 'rgba(244,63,94,0.6)');
  }
  ctx.restore();

  // ── keyboard ──
  paintKeyboard(ctx, L, y, hair);

  // Frame around keyboard + plot.
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(L.keys.x - 0.5, L.ruler.y - 0.5, L.keys.w + plot.w + 1, R.h + plot.h + 1, [8, 8, 2, 2]);
  ctx.stroke();

  paintFooter(ctx, L, input);
}

function strokeContour(
  ctx: Ctx2D,
  model: DisplayModel,
  L: RollImageLayout,
  x: (t: number) => number,
  y: (m: number) => number,
  scale: number,
): void {
  const { hopSeconds, length } = model.track;
  const midi = model.midi;
  const i0 = Math.max(0, Math.floor(L.t0 / hopSeconds) - 1);
  const i1 = Math.min(length - 1, Math.ceil(L.t1 / hopSeconds) + 1);
  const pps = L.plot.w / (L.t1 - L.t0);
  const framesPerDevPx = 1 / (hopSeconds * pps * scale);
  const path = new Path2D();
  if (framesPerDevPx <= 1.5) {
    let pen = false;
    for (let i = i0; i <= i1; i++) {
      const m = midi[i];
      if (!Number.isFinite(m)) {
        pen = false;
        continue;
      }
      if (pen) path.lineTo(x(i * hopSeconds), y(m));
      else path.moveTo(x(i * hopSeconds), y(m));
      pen = true;
    }
  } else {
    // Dense: one min/max pair per device-pixel column.
    let col = Number.NaN;
    let mn = 0;
    let mx = 0;
    let voiced = false;
    let pen = false;
    const flush = () => {
      if (!voiced) {
        pen = false;
        return;
      }
      const xx = L.plot.x + (col + 0.5) / scale;
      if (pen) path.lineTo(xx, y(mx));
      else path.moveTo(xx, y(mx));
      path.lineTo(xx, y(mn) + 0.01);
      pen = true;
    };
    for (let i = i0; i <= i1; i++) {
      const c = Math.floor((x(i * hopSeconds) - L.plot.x) * scale);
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
        mn = Math.min(mn, m);
        mx = Math.max(mx, m);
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
  ctx.lineWidth = 1.7;
  ctx.stroke(path);
}

function paintKeyboard(ctx: Ctx2D, L: RollImageLayout, y: (m: number) => number, hair: number): void {
  const K = L.keys;
  ctx.save();
  ctx.beginPath();
  ctx.rect(K.x, K.y, K.w, K.h);
  ctx.clip();
  ctx.fillStyle = OBSIDIAN;
  ctx.fillRect(K.x, K.y, K.w, K.h);
  const white = ctx.createLinearGradient(K.x, 0, K.x + K.w, 0);
  white.addColorStop(0, '#9EA5B4');
  white.addColorStop(0.18, '#C3C8D3');
  white.addColorStop(1, '#D6DAE2');
  const black = ctx.createLinearGradient(K.x, 0, K.x + K.w * BLACK_KEY_FRACTION, 0);
  black.addColorStop(0, '#0C0F15');
  black.addColorStop(0.85, '#1F2431');
  black.addColorStop(1, '#2A3040');
  const fontPx = Math.min(10.5, Math.max(8, L.rowH * 0.62));
  ctx.font = `600 ${fontPx}px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let c = 12 * Math.floor((L.lo - 1) / 12); c <= L.hi + 12; c += 12) {
    for (const pc of [0, 2, 4, 5, 7, 9, 11]) {
      const m = c + pc;
      const [bot, top] = whiteKeyExtent(m);
      const yTop = y(top);
      const yBot = y(bot);
      if (yBot < K.y || yTop > K.y + K.h) continue;
      ctx.fillStyle = white;
      ctx.fillRect(K.x, yTop, K.w, yBot - yTop);
      ctx.fillStyle = 'rgba(11,13,18,0.55)';
      ctx.fillRect(K.x, yBot - hair, K.w, hair);
      if (pc === 0) {
        ctx.fillStyle = '#3A4150';
        ctx.fillText(midiToNoteName(m), K.x + K.w - 5, (yTop + yBot) / 2 + 0.5);
      }
    }
  }
  for (let m = L.lo - 1; m <= L.hi + 1; m++) {
    if (!isBlackKey(m)) continue;
    const yTop = y(m + 0.5);
    ctx.fillStyle = black;
    ctx.beginPath();
    ctx.roundRect(K.x, yTop + 0.5, K.w * BLACK_KEY_FRACTION, L.rowH - 1, [0, 2, 2, 0]);
    ctx.fill();
  }
  ctx.fillStyle = C.line;
  ctx.fillRect(K.x + K.w - 1, K.y, 1, K.h);
  ctx.restore();
}

function caps(ctx: Ctx2D, text: string, xx: number, yy: number, color: string, size = 10, spacing = 1.2): void {
  ctx.font = `600 ${size}px ${SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let cx = xx;
  for (const ch of text.toUpperCase()) {
    ctx.fillText(ch, cx, yy);
    cx += ctx.measureText(ch).width + spacing;
  }
}

function paintLogo(ctx: Ctx2D, xx: number, yy: number, s: number): void {
  ctx.fillStyle = '#131722';
  ctx.strokeStyle = '#23293A';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(xx, yy, s, s, s * 0.22);
  ctx.fill();
  ctx.stroke();
  const u = s / 32;
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.roundRect(xx + 5 * u, yy + 17 * u, 9 * u, 4 * u, 1.5 * u);
  ctx.roundRect(xx + 16 * u, yy + 11 * u, 11 * u, 4 * u, 1.5 * u);
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 2 * u;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(xx + 4 * u, yy + 22 * u);
  ctx.bezierCurveTo(xx + 7 * u, yy + 21 * u, xx + 9 * u, yy + 19 * u, xx + 11 * u, yy + 19 * u);
  ctx.bezierCurveTo(xx + 13 * u, yy + 19 * u, xx + 14 * u, yy + 20 * u, xx + 16 * u, yy + 14 * u);
  ctx.bezierCurveTo(xx + 18 * u, yy + 9 * u, xx + 20 * u, yy + 12 * u, xx + 22 * u, yy + 11 * u);
  ctx.bezierCurveTo(xx + 24 * u, yy + 10 * u, xx + 26 * u, yy + 12 * u, xx + 28 * u, yy + 10 * u);
  ctx.stroke();
}

function paintHeader(ctx: Ctx2D, L: RollImageLayout, input: RollImageInput): void {
  const H = L.header!;
  const d = L.diagnostics;
  const name = (m: number | null) => (m === null ? '—' : midiToNoteName(m));

  paintLogo(ctx, H.x, H.y, 22);
  caps(ctx, 'Contour · Vocal Pitch Lab', H.x + 32, H.y + 15, C.ink3, 10, 1.4);

  const stem = input.fileName.replace(/\.[^.]+$/, '');
  ctx.font = `600 24px ${SANS}`;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const tilesW = 4 * 156 + 3 * 10;
  const maxTitle = H.w - tilesW - 40;
  let title = stem;
  while (title.length > 4 && ctx.measureText(title).width > maxTitle) title = title.slice(0, -2);
  if (title !== stem) title = `${title.slice(0, -1)}…`;
  ctx.fillText(title, H.x, H.y + 52);

  const parts = [formatDuration(input.duration), `${input.model.notes.length} notes`];
  if (input.model.key) parts.push(input.model.key.label);
  const t = input.model.transpose;
  if (t) parts.push(`transposed ${t > 0 ? '+' : '−'}${Math.abs(t)} st`);
  if (input.t0 > 0.01 || input.t1 < input.duration - 0.01) parts.push(`showing ${formatRulerTime(input.t0, 0.1)}–${formatRulerTime(input.t1, 0.1)}`);
  ctx.font = `500 12.5px ${SANS}`;
  ctx.fillStyle = INK2;
  ctx.fillText(parts.join('  ·  '), H.x, H.y + 74);

  // Range ribbon: a mini keyboard with the sung range, tessitura and ceiling.
  paintRangeRibbon(ctx, { x: H.x, y: H.y + 86, w: Math.min(520, maxTitle), h: 16 }, d, input.ceiling);

  // Stat tiles.
  const tiles: { label: string; value: string; sub: string; tone: 'ink' | 'alert' | 'ok' }[] = [
    {
      label: 'Range',
      value: d.lowest === null ? '—' : `${name(d.lowest)}–${name(d.highest)}`,
      sub: d.span === null ? '' : `${d.span} st · ${(d.span / 12).toFixed(1)} oct`,
      tone: 'ink',
    },
    { label: 'Tessitura', value: d.tessituraLo === null ? '—' : `${name(d.tessituraLo)}–${name(d.tessituraHi)}`, sub: 'middle 80% of time', tone: 'ink' },
    {
      label: 'Median pitch',
      value: d.median === null ? '—' : midiToNoteName(Math.round(d.median)),
      sub: d.median === null ? '' : `${Math.round((d.median - Math.round(d.median)) * 100) >= 0 ? '+' : '−'}${Math.abs(Math.round((d.median - Math.round(d.median)) * 100))}¢ · ${midiToHz(d.median).toFixed(0)} Hz`,
      tone: 'ink',
    },
    {
      label: 'Vocal ceiling',
      value: midiToNoteName(input.ceiling),
      sub: d.aboveCount ? `${d.aboveCount} note${d.aboveCount === 1 ? '' : 's'} above` : d.headroom !== null ? `${d.headroom} st headroom` : 'no notes',
      tone: d.aboveCount ? 'alert' : 'ok',
    },
  ];
  let tx = H.x + H.w - tilesW;
  const ty = H.y + 30;
  for (const tile of tiles) {
    const alert = tile.tone === 'alert';
    ctx.beginPath();
    ctx.roundRect(tx, ty, 156, 66, 8);
    ctx.fillStyle = alert ? 'rgba(244,63,94,0.08)' : C.panel;
    ctx.fill();
    ctx.strokeStyle = alert ? 'rgba(244,63,94,0.45)' : C.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    caps(ctx, tile.label, tx + 12, ty + 19, alert ? '#F43F5E' : C.ink3, 9.5, 1);
    ctx.font = `600 19px ${MONO}`;
    ctx.fillStyle = alert ? '#F43F5E' : tile.label === 'Median pitch' ? C.contour : INK;
    ctx.textAlign = 'left';
    ctx.fillText(tile.value, tx + 12, ty + 43);
    ctx.font = `500 10.5px ${MONO}`;
    ctx.fillStyle = tile.tone === 'ok' ? '#34D399' : C.ink3;
    ctx.fillText(tile.sub, tx + 12, ty + 58);
    tx += 166;
  }

  ctx.fillStyle = C.line;
  ctx.fillRect(H.x, H.y + H.h - 10, H.w, 1);
}

function paintRangeRibbon(ctx: Ctx2D, box: Box, d: Diagnostics, ceiling: number): void {
  if (d.lowest === null || d.highest === null) return;
  const lo = Math.min(d.lowest, ceiling) - 5;
  const hi = Math.max(d.highest, ceiling) + 5;
  const n = hi - lo + 1;
  const kw = box.w / n;
  const xOf = (m: number) => box.x + (m - lo) * kw;
  for (let m = lo; m <= hi; m++) {
    ctx.fillStyle = isBlackKey(m) ? '#1A1F2B' : '#2A3142';
    ctx.fillRect(xOf(m) + 0.5, box.y, kw - 1, box.h);
  }
  // Sung range, then tessitura on top.
  ctx.fillStyle = 'rgba(56,189,248,0.35)';
  ctx.fillRect(xOf(d.lowest), box.y, (d.highest - d.lowest + 1) * kw, box.h);
  if (d.tessituraLo !== null && d.tessituraHi !== null) {
    ctx.fillStyle = 'rgba(56,189,248,0.85)';
    ctx.fillRect(xOf(d.tessituraLo), box.y + 4, (d.tessituraHi - d.tessituraLo + 1) * kw, box.h - 8);
  }
  // Ceiling marker sits on the boundary above the ceiling key.
  const cx = xOf(ceiling + 1);
  ctx.fillStyle = '#F43F5E';
  ctx.fillRect(cx - 1, box.y - 3, 2, box.h + 6);
  ctx.font = `600 9.5px ${MONO}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.ink3;
  ctx.fillText(midiToNoteName(d.lowest), xOf(d.lowest), box.y + box.h + 4);
  ctx.textAlign = 'right';
  ctx.fillText(midiToNoteName(d.highest), xOf(d.highest + 1), box.y + box.h + 4);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}

function paintFooter(ctx: Ctx2D, L: RollImageLayout, input: RollImageInput): void {
  const F = L.footer;
  const cy = F.y + F.h / 2 + 2;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `500 11px ${SANS}`;
  let xx = F.x;
  const item = (draw: () => void, label: string) => {
    draw();
    ctx.fillStyle = INK2;
    ctx.fillText(label, xx + 22, cy);
    xx += 22 + ctx.measureText(label).width + 22;
  };
  item(() => {
    ctx.fillStyle = C.noteFill;
    ctx.beginPath();
    ctx.roundRect(xx, cy - 5, 16, 10, 2.5);
    ctx.fill();
  }, 'Note');
  item(() => {
    ctx.fillStyle = C.alertFill;
    ctx.beginPath();
    ctx.roundRect(xx, cy - 5, 16, 10, 2.5);
    ctx.fill();
  }, 'Above ceiling');
  item(() => {
    ctx.strokeStyle = C.contour;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(xx, cy + 3);
    ctx.bezierCurveTo(xx + 5, cy - 6, xx + 10, cy + 6, xx + 16, cy - 3);
    ctx.stroke();
  }, 'Pitch contour');
  item(() => {
    ctx.strokeStyle = C.alertLine;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xx, cy);
    ctx.lineTo(xx + 16, cy);
    ctx.stroke();
    ctx.setLineDash([]);
  }, 'Vocal ceiling');

  const when = input.exportedAt;
  const stamp = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = C.ink3;
  ctx.font = `500 10.5px ${MONO}`;
  ctx.fillText(`Analyzed locally · ${stamp}`, F.x + F.w, cy);
  ctx.textAlign = 'left';
}

/** Offscreen canvas of the given device size (OffscreenCanvas when available). */
function createCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export interface RenderedImage {
  blob: Blob;
  width: number;
  height: number;
  scale: number;
}

/** Renders the full-resolution PNG. The canvas's backing store is released right after encoding. */
export async function renderRollImage(input: RollImageInput, opts: RollImageOptions): Promise<RenderedImage> {
  await document.fonts?.ready;
  const L = layoutRollImage(input, opts);
  const canvas = createCanvas(L.deviceWidth, L.deviceHeight);
  try {
    const ctx = canvas.getContext('2d') as Ctx2D | null;
    if (!ctx) throw new Error('This browser could not create a drawing surface for the image.');
    paintRollImage(ctx, L, input, opts);
    const blob =
      'convertToBlob' in canvas
        ? await canvas.convertToBlob({ type: 'image/png' })
        : await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
          );
    return { blob, width: L.deviceWidth, height: L.deviceHeight, scale: L.scale };
  } finally {
    // Free the (possibly 40+ MB) backing store now instead of waiting for GC.
    canvas.width = 0;
    canvas.height = 0;
  }
}
