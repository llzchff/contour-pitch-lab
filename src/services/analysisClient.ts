import type { AnalysisParams, AnalysisResult, AnalysisStage } from '../types/audio';
import type { PreparedAudio, WorkerRequest, WorkerResponse } from '../workers/protocol';
import type { AnalysisSummary, NoteBlock, PitchTrack } from '../types/audio';
import PitchWorker from '../workers/pitch.worker.ts?worker&inline';

export type WorkerProgress = (stage: AnalysisStage, fraction: number) => void;

export class AbortError extends Error {
  constructor() {
    super('Analysis cancelled');
    this.name = 'AbortError';
  }
}

interface Pending {
  resolve: (value: never) => void;
  reject: (err: Error) => void;
  onProgress?: WorkerProgress | undefined;
}

/**
 * Promise wrapper around the pitch worker. Cancelling terminates the worker
 * outright (the DSP loop is synchronous, so a message could not interrupt it)
 * and a fresh one is spun up on the next request.
 */
export class AnalysisClient {
  private worker: Worker | null = null;
  /** Blob URL behind the inlined worker script, revoked once the worker is running. */
  private workerUrl: string | null = null;
  private nextJob = 1;
  private pending = new Map<number, Pending>();

  prepare(channels: Float32Array[], sampleRate: number, targetRate: number, onProgress?: WorkerProgress): Promise<PreparedAudio> {
    return this.request(
      { type: 'prepare', jobId: 0, channels, sampleRate, targetRate },
      channels.map((c) => c.buffer as ArrayBuffer),
      onProgress,
    );
  }

  /** `pcm` is copied before transfer, so the caller keeps its buffer. */
  analyze(pcm: Float32Array, sampleRate: number, params: AnalysisParams, onProgress?: WorkerProgress): Promise<AnalysisResult> {
    const copy = pcm.slice();
    return this.request({ type: 'analyze', jobId: 0, pcm: copy, sampleRate, params }, [copy.buffer as ArrayBuffer], onProgress);
  }

  /**
   * Re-segment an existing track with new note params (no pitch tracking).
   * The track is copied to the worker; the returned result shares it.
   */
  async segment(track: PitchTrack, params: AnalysisParams): Promise<AnalysisResult> {
    const { midi, confidence, time, hopSeconds, length, sampleRate, hopSize, freq, rmsDb } = track;
    const out = await this.request<{ notes: NoteBlock[]; summary: AnalysisSummary }>(
      { type: 'segment', jobId: 0, track: { midi, confidence, time, hopSeconds, length, sampleRate, hopSize, freq, rmsDb }, params },
      [],
    );
    return { params, track, notes: out.notes, summary: out.summary };
  }

  get busy(): boolean {
    return this.pending.size > 0;
  }

  cancelAll(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.releaseWorkerUrl();
    const err = new AbortError();
    this.pending.forEach((p) => p.reject(err));
    this.pending.clear();
  }

  dispose(): void {
    this.cancelAll();
  }

  private request<T>(msg: WorkerRequest, transfer: Transferable[], onProgress?: WorkerProgress): Promise<T> {
    const worker = this.ensureWorker();
    const jobId = this.nextJob++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(jobId, { resolve: resolve as (v: never) => void, reject, onProgress });
      worker.postMessage({ ...msg, jobId }, transfer);
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Inlined into the bundle (a Blob URL at runtime), so the app also runs
    // from a single HTML file opened straight from disk (file://).
    const worker = this.createWorker();
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.handle(e.data);
    worker.onerror = (e) => {
      e.preventDefault();
      const err = new Error(e.message || 'Analysis worker crashed');
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
      worker.terminate();
      if (this.worker === worker) this.worker = null;
      this.releaseWorkerUrl();
    };
    this.worker = worker;
    return worker;
  }

  /**
   * Vite's inline wrapper creates a Blob URL for the worker script. The worker
   * revokes it itself, except on pages opened from disk, where the page's
   * opaque origin doesn't let it. So the URL is caught here and revoked by the
   * page as soon as the worker answers (by then it has certainly loaded).
   */
  private createWorker(): Worker {
    const create = URL.createObjectURL;
    let url: string | null = null;
    URL.createObjectURL = (obj: Blob | MediaSource) => (url = create.call(URL, obj));
    try {
      return new PitchWorker({ name: 'pitch-analysis' });
    } finally {
      URL.createObjectURL = create;
      this.workerUrl = url;
    }
  }

  private releaseWorkerUrl(): void {
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    this.workerUrl = null;
  }

  private handle(msg: WorkerResponse): void {
    this.releaseWorkerUrl();
    const p = this.pending.get(msg.jobId);
    if (!p) return;
    switch (msg.type) {
      case 'progress':
        p.onProgress?.(msg.stage, msg.fraction);
        break;
      case 'prepared':
        this.pending.delete(msg.jobId);
        p.resolve(msg.prepared as never);
        break;
      case 'result':
        this.pending.delete(msg.jobId);
        p.resolve(msg.result as never);
        break;
      case 'segmented':
        this.pending.delete(msg.jobId);
        p.resolve({ notes: msg.notes, summary: msg.summary } as never);
        break;
      case 'error':
        this.pending.delete(msg.jobId);
        p.reject(new Error(msg.message));
        break;
    }
  }
}

export const analysisClient = new AnalysisClient();
