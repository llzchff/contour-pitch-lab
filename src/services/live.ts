/**
 * Live re-analysis: inspector changes are applied to the store immediately,
 * then debounced into a worker job. Note-only params (min note duration,
 * gap bridge) re-run segmentation on the existing contour in a few ms; the
 * rest re-run the full pitch tracker. The piano roll stays interactive and
 * keeps showing the previous result until the new one arrives, and every
 * completed run becomes an undoable history step.
 */
import { sanitizeParams } from '../dsp/analyze';
import { docFromResult } from '../editing/document';
import { useStudio, type StudioState } from '../state/store';
import type { AnalysisParams } from '../types/audio';
import { AbortError, analysisClient } from './analysisClient';
import { commitDoc, onHistoryNavigate } from './editing';

export const LIVE_DEBOUNCE_MS = 300;
const SEGMENT_ONLY: (keyof AnalysisParams)[] = ['minNoteDurationMs', 'gapBridgeMs'];

let timer: ReturnType<typeof setTimeout> | undefined;
let job = 0;

function setLive(patch: Partial<StudioState['live']>): void {
  useStudio.setState((s) => ({ live: { ...s.live, ...patch } }));
}

function same(a: AnalysisParams, b: AnalysisParams): boolean {
  return (Object.keys(a) as (keyof AnalysisParams)[]).every((k) => Math.abs(a[k] - b[k]) < 1e-9);
}

/** Change detection params and schedule a live update. */
export function updateParams(patch: Partial<AnalysisParams>): void {
  useStudio.getState().setParams(patch);
  scheduleLive();
}

export function resetParamsLive(): void {
  useStudio.getState().resetParams();
  scheduleLive();
}

export function scheduleLive(delay = LIVE_DEBOUNCE_MS): void {
  clearTimeout(timer);
  const s = useStudio.getState();
  if (!s.result || s.status !== 'ready') return;
  setLive({ pending: true });
  timer = setTimeout(() => void runLive(), delay);
}

/** Abandon any scheduled or running live job (new file, undo, close). */
export function cancelLive(): void {
  clearTimeout(timer);
  const wasRunning = useStudio.getState().live.running;
  job++;
  if (wasRunning) analysisClient.cancelAll();
  setLive({ pending: false, running: false, progress: 0 });
}

onHistoryNavigate(() => cancelLive());

async function runLive(): Promise<void> {
  const s = useStudio.getState();
  const { audio, result } = s;
  if (!audio || !result || s.status !== 'ready') {
    setLive({ pending: false });
    return;
  }
  const params = sanitizeParams(s.params, audio.analysisSampleRate);
  if (same(params, result.params)) {
    setLive({ pending: false });
    return;
  }
  const segmentOnly = (Object.keys(params) as (keyof AnalysisParams)[]).every(
    (k) => SEGMENT_ONLY.includes(k) || Math.abs(params[k] - result.params[k]) < 1e-9,
  );
  const my = ++job;
  if (useStudio.getState().live.running) analysisClient.cancelAll();
  setLive({ pending: false, running: true, progress: 0, segmentOnly });

  try {
    const next = segmentOnly
      ? await analysisClient.segment(result.track, params)
      : await analysisClient.analyze(audio.pcm, audio.analysisSampleRate, params, (_stage, f) => {
          if (my === job) setLive({ progress: f });
        });
    if (my !== job || useStudio.getState().audio !== audio) return;
    commitDoc(docFromResult(next, segmentOnly ? 'Re-segment notes' : 'Re-analysis'));
    setLive({ running: false, progress: 1 });
    // The user may have kept dragging while we worked.
    const latest = sanitizeParams(useStudio.getState().params, audio.analysisSampleRate);
    if (!same(latest, next.params)) scheduleLive(0);
  } catch (err) {
    if (my !== job) return;
    setLive({ running: false, progress: 0 });
    if (!(err instanceof AbortError)) console.warn('Live re-analysis failed:', err);
  }
}
