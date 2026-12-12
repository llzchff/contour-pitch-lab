import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { player } from '../audio/playback/engine';

export interface Size {
  width: number;
  height: number;
}

/** Tracks an element's content-box size via ResizeObserver. */
export function useElementSize<T extends HTMLElement>(): [RefObject<T | null>, Size] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Sizes a canvas for the device pixel ratio and returns a context in CSS-pixel units. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

/**
 * Calls `onTick(time)` whenever the transport position changes (playing,
 * seeking, stopping). One rAF loop per subscriber; idle frames are a single
 * comparison, so overlay canvases only repaint when the playhead moves.
 */
export function usePlayhead(onTick: (time: number) => void, deps: unknown[] = []): void {
  const cb = useRef(onTick);
  cb.current = onTick;
  useEffect(() => {
    let raf = 0;
    let last = Number.NaN;
    const loop = () => {
      const t = player.currentTime;
      if (t !== last) {
        last = t;
        cb.current(t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
