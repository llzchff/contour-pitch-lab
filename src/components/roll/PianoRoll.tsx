import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { KEYBOARD_WIDTH, RULER_HEIGHT } from '../../roll/geometry';
import { RollInteraction } from '../../roll/interaction';
import { RollRenderer } from '../../roll/renderer';
import { viewport } from '../../roll/viewport';
import { selectNotes, useDisplayModel } from '../../services/editing';
import { seekTo, setLoop } from '../../services/transport';
import { useStudio } from '../../state/store';
import { SelectionBar } from './SelectionBar';

/** Exposed so the toolbar and shortcuts can reach the live renderer. */
export const rollHandle: { renderer: RollRenderer | null; interaction: RollInteraction | null } = {
  renderer: null,
  interaction: null,
};

/**
 * Dual-layer HiDPI piano roll: a grid + note-block canvas, a contour canvas
 * on top, DOM marks for playhead/loop/hover/selection, a time ruler and a
 * playable keyboard. Drawing and input live in roll/renderer and
 * roll/interaction; this component mounts the elements and forwards state.
 */
export function PianoRoll() {
  const plotRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLCanvasElement>(null);
  const contourRef = useRef<HTMLCanvasElement>(null);
  const stickyRef = useRef<HTMLCanvasElement>(null);
  const loopRef = useRef<HTMLDivElement>(null);
  const hoverRowRef = useRef<HTMLDivElement>(null);
  const hoverLineRef = useRef<HTMLDivElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  const pitchLineRef = useRef<HTMLDivElement>(null);
  const pitchBandRef = useRef<HTMLDivElement>(null);
  const pitchTargetRef = useRef<HTMLDivElement>(null);
  const pitchLabelRef = useRef<HTMLDivElement>(null);
  const pitchNoteRef = useRef<HTMLSpanElement>(null);
  const pitchCentsRef = useRef<HTMLSpanElement>(null);
  const pitchHzRef = useRef<HTMLSpanElement>(null);
  const pitchTagRef = useRef<HTMLSpanElement>(null);
  const capRef = useRef<HTMLDivElement>(null);
  const ceilingRef = useRef<HTMLDivElement>(null);
  const ceilingLabelRef = useRef<HTMLSpanElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const keyboardRef = useRef<HTMLCanvasElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const hoverDotRef = useRef<HTMLDivElement>(null);
  const cornerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<RollRenderer | null>(null);

  const audio = useStudio((s) => s.audio);
  const model = useDisplayModel();
  const selection = useStudio((s) => s.selection);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const labelMode = useStudio((s) => s.labelMode);
  const solfegeDo = useStudio((s) => s.solfegeDo);
  const showContour = useStudio((s) => s.showContour);
  const showPitchLine = useStudio((s) => s.showPitchLine);
  const follow = useStudio((s) => s.followPlayhead);
  const loop = useStudio((s) => s.loop);
  const loopEnabled = useStudio((s) => s.loopEnabled);

  const doPc = solfegeDo === 'auto' ? (model?.key?.doPc ?? 0) : solfegeDo;
  const selected = useMemo(() => new Set(selection), [selection]);

  // Mount renderer + interaction once.
  useLayoutEffect(() => {
    const renderer = new RollRenderer(
      {
        notes: notesRef.current!,
        contour: contourRef.current!,
        sticky: stickyRef.current!,
        ruler: rulerRef.current!,
        keyboard: keyboardRef.current!,
      },
      {
        loop: loopRef.current!,
        hoverRow: hoverRowRef.current!,
        hoverLine: hoverLineRef.current!,
        outline: outlineRef.current!,
        playhead: playheadRef.current!,
        dot: dotRef.current!,
        rulerCap: capRef.current!,
        ceiling: ceilingRef.current!,
        ceilingLabel: ceilingLabelRef.current!,
        pitchLine: pitchLineRef.current!,
        pitchBand: pitchBandRef.current!,
        pitchTarget: pitchTargetRef.current!,
        pitchLabel: pitchLabelRef.current!,
        pitchNote: pitchNoteRef.current!,
        pitchCents: pitchCentsRef.current!,
        pitchHz: pitchHzRef.current!,
        pitchTag: pitchTagRef.current!,
      },
      viewport,
    );
    const interaction = new RollInteraction(
      {
        plot: plotRef.current!,
        ruler: rulerRef.current!,
        keyboard: keyboardRef.current!,
        tooltip: tooltipRef.current!,
        hoverDot: hoverDotRef.current!,
        corner: cornerRef.current!,
        marquee: marqueeRef.current!,
        ceilingHandle: ceilingRef.current!,
      },
      renderer,
      viewport,
      {
        seek: seekTo,
        commitLoop: (region, created) => setLoop(region, created ? true : undefined),
        userScrolled: () => useStudio.getState().setFollow(false),
        duration: () => useStudio.getState().audio?.duration ?? 0,
        select: selectNotes,
        selection: () => useStudio.getState().selection,
        setCeiling: (m) => useStudio.getState().setVocalCeiling(m),
      },
    );
    interaction.attach();
    renderer.start();
    rendererRef.current = renderer;
    rollHandle.renderer = renderer;
    rollHandle.interaction = interaction;

    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      renderer.resize(Math.floor(width), Math.floor(height));
    });
    ro.observe(plotRef.current!);
    return () => {
      ro.disconnect();
      interaction.detach();
      renderer.destroy();
      rendererRef.current = null;
      rollHandle.renderer = null;
      rollHandle.interaction = null;
    };
  }, []);

  // New file → reset the view; re-analysis or edits of the same file keep it.
  const fittedFor = useRef<string>('');
  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !audio || !model) return;
    viewport.setDuration(audio.duration);
    const id = `${audio.fileName}|${audio.duration}|${audio.fileSizeBytes}`;
    if (fittedFor.current !== id) {
      fittedFor.current = id;
      r.requestFit({ time: true, pitch: true });
    }
  }, [audio, model]);

  useEffect(() => {
    rendererRef.current?.setData({ model, selected, ceiling, labelMode, doPc, showContour, showPitchLine, follow, loop, loopEnabled });
  }, [model, selected, ceiling, labelMode, doPc, showContour, showPitchLine, follow, loop, loopEnabled]);

  return (
    <div
      className="grid h-full min-h-0 select-none"
      style={{ gridTemplateColumns: `${KEYBOARD_WIDTH}px minmax(0,1fr)`, gridTemplateRows: `${RULER_HEIGHT}px minmax(0,1fr)` }}
    >
      <div className="flex items-center justify-center border-b border-r border-line bg-panel">
        <div ref={cornerRef} className="readout truncate px-1 text-[10px] text-contour" aria-live="off" />
      </div>
      <div className="relative min-w-0 overflow-hidden">
        <canvas ref={rulerRef} className="absolute inset-0 touch-none" aria-label="Time ruler. Drag to set a loop region." />
        <div ref={capRef} className="pointer-events-none absolute bottom-0 left-0 hidden">
          <svg width="13" height="9" viewBox="0 0 13 9" className="-ml-[6px] block" aria-hidden="true">
            <path d="M0.5 0h12L6.5 8.5Z" fill="#E7EAF2" />
          </svg>
        </div>
      </div>
      <div className="relative min-h-0 overflow-hidden">
        <canvas ref={keyboardRef} className="absolute inset-0 cursor-pointer touch-none" aria-label="Piano keyboard. Press keys to hear reference pitches." />
      </div>
      <div ref={plotRef} className="relative min-h-0 min-w-0 cursor-crosshair overflow-hidden touch-none">
        <canvas ref={notesRef} className="absolute left-0 top-0 will-change-transform" />
        <canvas ref={contourRef} className="pointer-events-none absolute left-0 top-0 will-change-transform" />
        <canvas ref={stickyRef} className="pointer-events-none absolute left-0 top-0" />
        {/* DOM overlay: moved with transforms only, so playback costs no canvas repaints */}
        <div ref={loopRef} className="pointer-events-none absolute inset-y-0 left-0 hidden border-x" />
        <div ref={hoverRowRef} className="pointer-events-none absolute inset-x-0 top-0 hidden bg-white/[0.035]" />
        <div ref={hoverLineRef} className="pointer-events-none absolute inset-y-0 left-0 hidden w-px bg-ink/20" />
        <div ref={outlineRef} className="pointer-events-none absolute left-0 top-0 hidden rounded-[4px] border-[1.5px] border-white/85" />
        {/* Pitch line: the sung pitch under the playhead, across the whole roll */}
        <div ref={pitchLineRef} className="pointer-events-none absolute inset-x-0 top-0 -mt-px hidden h-0" data-testid="roll-pitch-line" />
        <div ref={pitchBandRef} className="pointer-events-none absolute left-0 top-0 hidden" />
        <div ref={pitchTargetRef} className="pointer-events-none absolute left-0 top-0 -mt-px hidden h-px bg-ink/70" />
        <div ref={playheadRef} className="pointer-events-none absolute inset-y-0 left-0 hidden w-0">
          <div className="absolute inset-y-0 -left-[2px] w-[5px] bg-ink/20" />
          <div className="absolute inset-y-0 -left-[0.75px] w-[1.5px] bg-ink" />
        </div>
        <div ref={dotRef} className="pointer-events-none absolute left-0 top-0 hidden">
          <div className="absolute -left-[7px] -top-[7px] h-[14px] w-[14px] rounded-full bg-contour/25" />
          <div className="absolute -left-[4px] -top-[4px] h-[8px] w-[8px] rounded-full border-[1.5px] border-ink bg-contour" />
        </div>
        <div
          ref={pitchLabelRef}
          data-testid="roll-pitch-label"
          className="pointer-events-none absolute left-0 top-0 z-[4] hidden whitespace-nowrap rounded-lg border-[1.5px] bg-panel/95 px-2.5 py-[3px] shadow-[0_8px_22px_-10px_rgb(0_0_0/0.85)]"
        >
          <span ref={pitchNoteRef} className="readout text-[15px] font-bold text-ink" />{' '}
          <span ref={pitchCentsRef} className="readout ml-1.5 text-[12.5px] font-semibold" />{' '}
          <span ref={pitchHzRef} className="readout ml-1.5 text-[11.5px] text-ink-2" />{' '}
          <span ref={pitchTagRef} className="ml-1.5 text-[10px] uppercase tracking-[0.08em] text-ink-3" />
        </div>
        <div
          ref={marqueeRef}
          className="pointer-events-none absolute left-0 top-0 hidden rounded-[2px] border border-contour/80 bg-contour/10"
        />
        {/* Vocal ceiling handle: drag the label (or the dashed line itself) to move it */}
        <div ref={ceilingRef} className="absolute left-0 top-0 hidden" title="Drag to set your vocal ceiling">
          <span
            ref={ceilingLabelRef}
            className="readout absolute left-2 -translate-y-1/2 cursor-ns-resize whitespace-nowrap rounded-full border border-alert/60 bg-obsidian/90 px-2 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-alert shadow-[0_0_0_3px_rgba(11,13,18,0.6)] hover:bg-alert hover:text-white"
          />
        </div>
        <div ref={hoverDotRef} className="pointer-events-none absolute left-0 top-0 z-[5] hidden">
          <div className="-ml-[4.5px] -mt-[4.5px] h-[9px] w-[9px] rounded-full border-[1.5px] border-obsidian bg-contour shadow-[0_0_0_3px_rgb(56_189_248/0.28)]" />
        </div>
        <div
          ref={tooltipRef}
          role="tooltip"
          className="pointer-events-none absolute left-0 top-0 z-10 rounded-md border border-line-strong bg-raised/95 px-2.5 py-1.5 opacity-0 shadow-[0_10px_28px_-10px_rgb(0_0_0/0.8)] backdrop-blur transition-opacity duration-100"
        >
          <div className="flex items-baseline justify-between gap-4">
            <span data-slot="time" className="readout whitespace-nowrap text-[10.5px] text-ink-2" />
            <span data-slot="tag" className="whitespace-nowrap text-[9.5px] uppercase tracking-[0.08em] text-ink-3" />
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 whitespace-nowrap">
            <span data-slot="note" className="readout text-[15px] font-semibold text-ink" />
            <span data-slot="cents" className="readout text-[12.5px] font-semibold" />
            <span data-slot="hz" className="readout ml-1 text-[11.5px] text-ink-2" />
          </div>
          <div data-slot="sung" className="readout whitespace-nowrap text-[10.5px] text-ink-3" />
          <div data-slot="block" className="readout mt-0.5 whitespace-nowrap text-[10.5px] text-ink-3" />
        </div>
        <SelectionBar />
        <div className="pointer-events-none absolute bottom-2 right-3 text-[10.5px] text-ink-3/70">
          Drag: select · Wheel: zoom · Ctrl/Alt+wheel: pitch zoom · Space/middle-drag: pan · Drag ruler: loop · ? all shortcuts
        </div>
      </div>
    </div>
  );
}
