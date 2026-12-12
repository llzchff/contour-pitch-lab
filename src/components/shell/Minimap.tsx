import { useEffect, useRef } from 'react';
import { player } from '../../audio/playback/engine';
import { pickPeakLevel } from '../../dsp/peaks';
import { prepareCanvas, useElementSize } from '../../hooks/canvas';
import { formatClock } from '../../lib/format';
import { viewport } from '../../roll/viewport';
import { seekTo } from '../../services/transport';
import { useStudio } from '../../state/store';
import { useDisplayModel } from '../../services/editing';
import type { LoadedAudio, NoteBlock } from '../../types/audio';

const NOTE_STRIP = 5;
const EDGE_PX = 5;

function drawWaveform(ctx: CanvasRenderingContext2D, audio: LoadedAudio, notes: NoteBlock[] | null, ceiling: number, w: number, h: number) {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const cols = Math.max(1, Math.floor(w * dpr));
  const level = pickPeakLevel(audio.peaks, cols);
  const top = NOTE_STRIP + 3;
  const mid = top + (h - top) / 2;
  const amp = (h - top) / 2 - 2;

  let peak = 0.001;
  for (let i = 0; i < level.data.length; i++) peak = Math.max(peak, Math.abs(level.data[i]));
  const gain = Math.min(4, 0.95 / peak);

  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(0, Math.round(mid), w, 1);
  ctx.fillStyle = 'rgba(169,176,194,0.55)';
  const per = level.bucketCount / cols;
  for (let c = 0; c < cols; c++) {
    const b0 = Math.floor(c * per);
    const b1 = Math.max(b0 + 1, Math.floor((c + 1) * per));
    let lo = 0;
    let hi = 0;
    for (let b = b0; b < b1 && b < level.bucketCount; b++) {
      lo = Math.min(lo, level.data[2 * b]);
      hi = Math.max(hi, level.data[2 * b + 1]);
    }
    const y0 = mid - hi * gain * amp;
    const y1 = mid - lo * gain * amp;
    ctx.fillRect(c / dpr, y0, 1 / dpr, Math.max(1 / dpr, y1 - y0));
  }

  if (notes) {
    for (const n of notes) {
      const x0 = (n.startTime / audio.duration) * w;
      const x1 = (n.endTime / audio.duration) * w;
      ctx.fillStyle = n.midiNote > ceiling ? '#F43F5E' : 'rgba(245,158,11,0.85)';
      ctx.fillRect(x0, 1, Math.max(1, x1 - x0 - 0.5), NOTE_STRIP - 1);
    }
  }
}

type Drag =
  | { kind: 'seek'; id: number }
  | { kind: 'box'; id: number; x0: number; grabT: number; span: number; moved: boolean }
  | { kind: 'start' | 'end'; id: number };

/**
 * Full-length waveform with note strip, loop band, playhead and — while the
 * piano roll is showing — a draggable/resizable viewport box.
 * Click = seek · drag box = pan · drag box edges = zoom · double-click = show all.
 */
export function Minimap() {
  const audio = useStudio((s) => s.audio);
  const notes = useDisplayModel()?.notes ?? null;
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const showBox = useStudio((s) => s.status === 'ready' && !!s.result && s.view === 'roll');
  const [wrapRef, size] = useElementSize<HTMLDivElement>();
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const cv = baseRef.current;
    if (!cv || size.width === 0) return;
    const ctx = prepareCanvas(cv, size.width, size.height);
    if (ctx && audio) drawWaveform(ctx, audio, notes, ceiling, size.width, size.height);
  }, [audio, notes, ceiling, size]);

  // Overlay: repaint only when playhead, viewport or loop changed.
  useEffect(() => {
    let raf = 0;
    let lastKey = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const cv = overlayRef.current;
      if (!cv || size.width === 0) return;
      const { loop, loopEnabled } = useStudio.getState();
      const t = player.currentTime;
      const key = `${t}|${viewport.version}|${loop?.start}|${loop?.end}|${loopEnabled}|${showBox}|${size.width}`;
      if (key === lastKey) return;
      lastKey = key;
      const ctx = prepareCanvas(cv, size.width, size.height);
      if (!ctx || !audio) return;
      const w = size.width;
      const h = size.height;
      const X = (s: number) => (s / audio.duration) * w;

      if (loop) {
        ctx.fillStyle = loopEnabled ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.06)';
        ctx.fillRect(X(loop.start), 0, X(loop.end) - X(loop.start), h);
      }
      if (showBox) {
        const { t0, t1 } = viewport.current;
        const xa = X(t0);
        const xb = Math.max(xa + 2, X(t1));
        ctx.fillStyle = 'rgba(11,13,18,0.5)';
        ctx.fillRect(0, 0, xa, h);
        ctx.fillRect(xb, 0, w - xb, h);
        ctx.fillStyle = 'rgba(231,234,242,0.05)';
        ctx.fillRect(xa, 0, xb - xa, h);
        ctx.strokeStyle = 'rgba(231,234,242,0.7)';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(xa) + 0.5, 0.5, Math.max(1, Math.round(xb - xa) - 1), h - 1);
        ctx.fillStyle = '#E7EAF2';
        ctx.fillRect(Math.round(xa), h / 2 - 6, 2, 12);
        ctx.fillRect(Math.round(xb) - 2, h / 2 - 6, 2, 12);
      }
      const x = Math.round(X(t));
      ctx.fillStyle = '#E7EAF2';
      ctx.fillRect(x, 0, 1, h);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [audio, size, showBox]);

  const timeAt = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (audio?.duration ?? 0);
  };

  const boxHit = (clientX: number, el: HTMLElement): 'start' | 'end' | 'box' | null => {
    if (!showBox || !audio) return null;
    const r = el.getBoundingClientRect();
    const x = clientX - r.left;
    const xa = (viewport.current.t0 / audio.duration) * r.width;
    const xb = (viewport.current.t1 / audio.duration) * r.width;
    const wide = xb - xa > 3 * EDGE_PX;
    if (wide && Math.abs(x - xa) <= EDGE_PX) return 'start';
    if (wide && Math.abs(x - xb) <= EDGE_PX) return 'end';
    if (x >= xa - 2 && x <= xb + 2) return 'box';
    return null;
  };

  const breakFollow = () => useStudio.getState().setFollow(false);

  return (
    <footer className="flex h-16 shrink-0 border-t border-line bg-panel">
      <div className="flex w-[92px] shrink-0 flex-col justify-center border-r border-line px-3">
        <span className="eyebrow">Overview</span>
        <span className="readout mt-1 text-[11px] text-ink-3">{audio ? formatClock(audio.duration, false) : '--:--'}</span>
      </div>
      <div
        ref={wrapRef}
        className={`relative min-w-0 flex-1 touch-none ${audio ? 'cursor-pointer' : ''}`}
        onPointerDown={(e) => {
          if (!audio || e.button !== 0) return;
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          const hit = boxHit(e.clientX, el);
          if (hit === 'start' || hit === 'end') {
            drag.current = { kind: hit, id: e.pointerId };
            breakFollow();
          } else if (hit === 'box') {
            const t = timeAt(e.clientX, el);
            const { t0, t1 } = viewport.current;
            drag.current = { kind: 'box', id: e.pointerId, x0: e.clientX, grabT: t - t0, span: t1 - t0, moved: false };
          } else {
            drag.current = { kind: 'seek', id: e.pointerId };
            seekTo(timeAt(e.clientX, el));
          }
        }}
        onPointerMove={(e) => {
          const el = e.currentTarget;
          const d = drag.current;
          if (!d || d.id !== e.pointerId) {
            const hit = boxHit(e.clientX, el);
            el.style.cursor = hit === 'start' || hit === 'end' ? 'ew-resize' : hit === 'box' ? 'grab' : audio ? 'pointer' : 'default';
            return;
          }
          const t = timeAt(e.clientX, el);
          const { t0, t1 } = viewport.current;
          if (d.kind === 'seek') player.seek(t);
          else if (d.kind === 'start') viewport.setTimeWindow(Math.min(t, t1 - 0.25), t1, false);
          else if (d.kind === 'end') viewport.setTimeWindow(t0, Math.max(t, t0 + 0.25), false);
          else if (d.kind === 'box') {
            if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
            if (!d.moved) breakFollow();
            d.moved = true;
            el.style.cursor = 'grabbing';
            const start = t - d.grabT;
            viewport.setTimeWindow(start, start + d.span, false);
          }
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d?.kind === 'box' && !d.moved) seekTo(timeAt(e.clientX, e.currentTarget));
        }}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => audio && showBox && viewport.setTimeWindow(0, audio.duration)}
        role="slider"
        aria-label="Playback position and visible range"
        aria-valuemin={0}
        aria-valuemax={audio?.duration ?? 0}
        tabIndex={audio ? 0 : -1}
        onKeyDown={(e) => {
          if (!audio) return;
          if (e.key === 'ArrowRight') seekTo(player.currentTime + 1);
          if (e.key === 'ArrowLeft') seekTo(player.currentTime - 1);
        }}
      >
        <canvas ref={baseRef} className="absolute inset-0" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0" />
        {!audio && (
          <div className="absolute inset-0 flex items-center justify-center text-[11.5px] text-ink-3">Waveform appears here once a file is loaded</div>
        )}
      </div>
    </footer>
  );
}
