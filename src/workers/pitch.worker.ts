/// <reference lib="webworker" />
/**
 * Analysis worker. Thin message adapter around the pure DSP modules so the
 * UI thread never runs a heavy loop.
 */
import { analyzePitch, summarize } from '../dsp/analyze';
import { segmentNotes } from '../dsp/segmentation';
import { buildPeakPyramid, pyramidTransferables } from '../dsp/peaks';
import { downmix, resample } from '../dsp/resample';
import type { AnalysisStage } from '../types/audio';
import type { WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

/** Map per-stage progress onto one 0..1 bar for the analyze request. */
const STAGE_SPAN: Partial<Record<AnalysisStage, [number, number]>> = {
  filtering: [0, 0.04],
  tracking: [0.04, 0.96],
  segmenting: [0.96, 1],
};

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function throttledProgress(jobId: number) {
  let last = 0;
  return (stage: AnalysisStage, local: number) => {
    const t = performance.now();
    if (local < 1 && t - last < 32) return;
    last = t;
    const span = STAGE_SPAN[stage] ?? [0, 1];
    post({ type: 'progress', jobId, stage, fraction: span[0] + (span[1] - span[0]) * local });
  };
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'prepare') {
      post({ type: 'progress', jobId: req.jobId, stage: 'resampling', fraction: 0 });
      const mono = downmix(req.channels);
      post({ type: 'progress', jobId: req.jobId, stage: 'resampling', fraction: 0.3 });
      const pcm = resample(mono, req.sampleRate, req.targetRate);
      post({ type: 'progress', jobId: req.jobId, stage: 'resampling', fraction: 0.85 });
      const peaks = buildPeakPyramid(pcm, req.targetRate);
      post(
        { type: 'prepared', jobId: req.jobId, prepared: { pcm, sampleRate: req.targetRate, peaks } },
        [pcm.buffer as ArrayBuffer, ...pyramidTransferables(peaks)],
      );
      return;
    }

    if (req.type === 'segment') {
      const t0 = performance.now();
      post({ type: 'progress', jobId: req.jobId, stage: 'segmenting', fraction: 0 });
      const notes = segmentNotes(req.track, req.params);
      const summary = summarize(req.track, notes, performance.now() - t0);
      post({ type: 'segmented', jobId: req.jobId, notes, summary });
      return;
    }

    if (req.type === 'analyze') {
      const result = analyzePitch(req.pcm, req.sampleRate, req.params, throttledProgress(req.jobId));
      const t = result.track;
      post({ type: 'result', jobId: req.jobId, result }, [
        t.time.buffer as ArrayBuffer,
        t.freq.buffer as ArrayBuffer,
        t.midi.buffer as ArrayBuffer,
        t.confidence.buffer as ArrayBuffer,
        t.rmsDb.buffer as ArrayBuffer,
      ]);
    }
  } catch (err) {
    post({ type: 'error', jobId: req.jobId, message: err instanceof Error ? err.message : String(err) });
  }
};
