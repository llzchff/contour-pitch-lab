import { useEffect, useMemo, useRef, useState } from 'react';
import { player } from '../../audio/playback/engine';
import { frameIndexAt } from '../../dsp/pitchTrack';
import { formatCents, isBlackKey, midiToHz, midiToNoteName } from '../../dsp/pitch';
import { prepareCanvas, useElementSize, usePlayhead } from '../../hooks/canvas';
import { formatClock, formatDuration } from '../../lib/format';
import { niceTimeStep } from '../../lib/stats';
import type { NoteBlock, PitchTrack } from '../../types/audio';

/** What the overview draws: (edited, transposed) notes and contour. */
interface OverviewData {
  notes: NoteBlock[];
  midi: Float32Array;
  track: PitchTrack;
}

const GUTTER = 42;
const RIGHT = 10;
const TOP = 8;
const AXIS = 20;

const C = {
  plot: '#0B0D12',
  lane: 'rgba(255,255,255,0.018)',
  rowLine: 'rgba(255,255,255,0.035)',
  octaveLine: '#23293A',
  label: '#808AA2',
  labelC: '#A9B0C2',
  contour: '#38BDF8',
  note: 'rgba(245,158,11,0.82)',
  alert: 'rgba(244,63,94,0.9)',
  alertFill: 'rgba(244,63,94,0.055)',
  ink: '#E7EAF2',
};

interface Geometry {
  width: number;
  height: number;
  lo: number;
  hi: number;
  duration: number;
  x: (t: number) => number;
  y: (midi: number) => number;
  t: (x: number) => number;
  rowH: number;
}

function useGeometry(result: OverviewData, duration: number, ceiling: number, width: number, height: number): Geometry {
  return useMemo(() => {
    let dataLo = Infinity;
    let dataHi = -Infinity;
    const { midi } = result;
    const { length } = result.track;
    for (let i = 0; i < length; i++) {
      const m = midi[i];
      if (Number.isFinite(m)) {
        if (m < dataLo) dataLo = m;
        if (m > dataHi) dataHi = m;
      }
    }
    if (!Number.isFinite(dataLo)) {
      dataLo = 55;
      dataHi = 67;
    }
    let lo = Math.floor(dataLo) - 1.5;
    let hi = Math.max(Math.ceil(dataHi) + 1.5, Math.min(ceiling + 1.5, Math.ceil(dataHi) + 8.5));
    if (hi - lo < 13) {
      const pad = (13 - (hi - lo)) / 2;
      lo -= pad;
      hi += pad;
    }
    const plotW = Math.max(1, width - GUTTER - RIGHT);
    const plotH = Math.max(1, height - TOP - AXIS);
    const dur = Math.max(duration, 0.001);
    return {
      width,
      height,
      lo,
      hi,
      duration: dur,
      rowH: plotH / (hi - lo),
      x: (t) => GUTTER + (t / dur) * plotW,
      y: (m) => TOP + ((hi - m) / (hi - lo)) * plotH,
      t: (x) => Math.min(dur, Math.max(0, ((x - GUTTER) / plotW) * dur)),
    };
  }, [result, duration, ceiling, width, height]);
}

function drawBase(ctx: CanvasRenderingContext2D, g: Geometry, result: OverviewData, ceiling: number) {
  const { width, height, lo, hi, x, y, rowH } = g;
  const plotBottom = height - AXIS;
  const plotRight = width - RIGHT;

  ctx.fillStyle = C.plot;
  ctx.fillRect(GUTTER, TOP, plotRight - GUTTER, plotBottom - TOP);

  // Semitone lanes + labels.
  ctx.font = '500 10px "JetBrains Mono Variable", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let n = Math.ceil(lo); n <= Math.floor(hi); n++) {
    const top = Math.max(TOP, y(n + 0.5));
    const bottom = Math.min(plotBottom, y(n - 0.5));
    if (isBlackKey(n)) {
      ctx.fillStyle = C.lane;
      ctx.fillRect(GUTTER, top, plotRight - GUTTER, bottom - top);
    }
    const isC = n % 12 === 0;
    ctx.fillStyle = isC ? C.octaveLine : C.rowLine;
    ctx.fillRect(GUTTER, Math.round(bottom), plotRight - GUTTER, 1);
    const pc = ((n % 12) + 12) % 12;
    if (isC || rowH >= 11 || (rowH >= 5.5 && (pc === 4 || pc === 7))) {
      ctx.fillStyle = isC ? C.labelC : C.label;
      ctx.fillText(midiToNoteName(n), GUTTER - 7, y(n));
    }
  }

  // Time grid + axis labels.
  const step = niceTimeStep(g.duration, plotRight - GUTTER);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let t = 0; t <= g.duration + 1e-6; t += step) {
    const px = Math.round(x(t));
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(px, TOP, 1, plotBottom - TOP);
    ctx.fillStyle = C.label;
    ctx.fillText(step < 1 ? formatDuration(t) : formatClock(t, false), Math.min(plotRight - 16, Math.max(GUTTER + 14, px)), height - 5);
  }

  // Ceiling zone.
  const ceilY = y(ceiling + 0.5);
  if (ceilY > TOP) {
    ctx.fillStyle = C.alertFill;
    ctx.fillRect(GUTTER, TOP, plotRight - GUTTER, ceilY - TOP);
    ctx.strokeStyle = C.alert;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(GUTTER, Math.round(ceilY) + 0.5);
    ctx.lineTo(plotRight, Math.round(ceilY) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = C.alert;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.font = '600 10px "JetBrains Mono Variable", ui-monospace, monospace';
    ctx.fillText(`CEILING ${midiToNoteName(ceiling)}`, plotRight - 6, ceilY - 3);
  } else {
    ctx.fillStyle = C.alert;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.font = '600 10px "JetBrains Mono Variable", ui-monospace, monospace';
    ctx.fillText(`CEILING ${midiToNoteName(ceiling)} ↑`, plotRight - 6, TOP + 4);
  }

  // Quantized note blocks.
  const h = Math.max(3, Math.min(14, rowH * 0.78));
  for (const n of result.notes) {
    const x0 = x(n.startTime);
    const w = Math.max(1.5, x(n.endTime) - x0);
    ctx.fillStyle = n.midiNote > ceiling ? C.alert : C.note;
    ctx.beginPath();
    ctx.roundRect(x0, y(n.midiNote) - h / 2, w, h, Math.min(2.5, w / 2));
    ctx.fill();
  }

  // Continuous contour.
  const { midi } = result;
  const { time, length } = result.track;
  ctx.save();
  ctx.beginPath();
  ctx.rect(GUTTER, TOP, plotRight - GUTTER, plotBottom - TOP);
  ctx.clip();
  ctx.strokeStyle = C.contour;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let pen = false;
  for (let i = 0; i < length; i++) {
    const m = midi[i];
    if (!Number.isFinite(m)) {
      pen = false;
      continue;
    }
    const px = x(time[i]);
    const py = y(m);
    if (pen) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
    pen = true;
  }
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = '#23293A';
  ctx.lineWidth = 1;
  ctx.strokeRect(GUTTER + 0.5, TOP + 0.5, plotRight - GUTTER - 1, plotBottom - TOP - 1);
}

interface Hover {
  x: number;
  y: number;
  text: string;
  sub: string;
}

export function PitchOverview({
  notes,
  midi,
  track,
  duration,
  ceiling,
}: OverviewData & { duration: number; ceiling: number }) {
  const result = useMemo(() => ({ notes, midi, track }), [notes, midi, track]);
  const [wrapRef, size] = useElementSize<HTMLDivElement>();
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const g = useGeometry(result, duration, ceiling, size.width, size.height);

  useEffect(() => {
    if (!baseRef.current || size.width === 0) return;
    const ctx = prepareCanvas(baseRef.current, size.width, size.height);
    if (ctx) drawBase(ctx, g, result, ceiling);
  }, [g, result, ceiling, size]);

  const drawOverlay = (t: number) => {
    const cv = overlayRef.current;
    if (!cv || size.width === 0) return;
    const ctx = prepareCanvas(cv, size.width, size.height);
    if (!ctx) return;
    const bottom = size.height - AXIS;
    if (hoverX.current !== null) {
      ctx.fillStyle = 'rgba(231,234,242,0.18)';
      ctx.fillRect(Math.round(hoverX.current), TOP, 1, bottom - TOP);
    }
    const px = Math.round(g.x(t));
    ctx.fillStyle = C.ink;
    ctx.fillRect(px, TOP, 1, bottom - TOP);
    ctx.beginPath();
    ctx.moveTo(px - 4, TOP);
    ctx.lineTo(px + 5, TOP);
    ctx.lineTo(px + 0.5, TOP + 5);
    ctx.fill();
  };
  usePlayhead(drawOverlay, [g, size]);

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (mx < GUTTER || mx > size.width - RIGHT || my > size.height - AXIS) {
      hoverX.current = null;
      setHover(null);
      drawOverlay(player.currentTime);
      return;
    }
    hoverX.current = mx;
    const t = g.t(mx);
    const i = frameIndexAt(result.track, t);
    const m = result.midi[i];
    const text = Number.isFinite(m) ? `${midiToNoteName(m)} ${formatCents((m - Math.round(m)) * 100)}` : 'Unvoiced';
    const sub = Number.isFinite(m) ? `${midiToHz(m).toFixed(1)} Hz · ${formatClock(t)}` : formatClock(t);
    setHover({ x: mx, y: my, text, sub });
    drawOverlay(player.currentTime);
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-[300px] w-full cursor-crosshair select-none"
      onPointerMove={onMove}
      onPointerLeave={() => {
        hoverX.current = null;
        setHover(null);
        drawOverlay(player.currentTime);
      }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        if (mx >= GUTTER) player.seek(g.t(mx));
      }}
    >
      <canvas ref={baseRef} className="absolute inset-0" aria-label="Pitch overview: continuous contour and quantized notes" role="img" />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0" />
      {hover && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-line-strong bg-raised/95 px-2.5 py-1.5 shadow-lg backdrop-blur"
          style={{
            left: Math.min(hover.x + 12, size.width - 150),
            top: Math.max(4, hover.y - 46),
          }}
        >
          <div className="readout text-[12px] font-semibold text-contour">{hover.text}</div>
          <div className="readout text-[10.5px] text-ink-3">{hover.sub}</div>
        </div>
      )}
    </div>
  );
}
