import type { AnalysisParams, AnalysisResult, AnalysisStage, AnalysisSummary, NoteBlock, PeakPyramid, PitchTrack } from '../types/audio';

/** The part of a PitchTrack segmentation needs (sent as copies). */
export type SegmentInput = Pick<PitchTrack, 'midi' | 'confidence' | 'time' | 'hopSeconds' | 'length' | 'sampleRate' | 'hopSize' | 'freq' | 'rmsDb'>;

/** Messages UI → worker. Every request carries a jobId echoed in responses. */
export type WorkerRequest =
  | {
      type: 'prepare';
      jobId: number;
      /** Per-channel PCM at the source rate (copies — transferred). */
      channels: Float32Array[];
      sampleRate: number;
      targetRate: number;
    }
  | {
      type: 'analyze';
      jobId: number;
      pcm: Float32Array;
      sampleRate: number;
      params: AnalysisParams;
    }
  | {
      /** Re-run note segmentation only (min note / gap params changed). */
      type: 'segment';
      jobId: number;
      track: SegmentInput;
      params: AnalysisParams;
    };

export interface PreparedAudio {
  pcm: Float32Array;
  sampleRate: number;
  peaks: PeakPyramid;
}

/** Messages worker → UI. `fraction` is 0..1 within the request. */
export type WorkerResponse =
  | { type: 'progress'; jobId: number; stage: AnalysisStage; fraction: number }
  | { type: 'prepared'; jobId: number; prepared: PreparedAudio }
  | { type: 'result'; jobId: number; result: AnalysisResult }
  | { type: 'segmented'; jobId: number; notes: NoteBlock[]; summary: AnalysisSummary }
  | { type: 'error'; jobId: number; message: string };
