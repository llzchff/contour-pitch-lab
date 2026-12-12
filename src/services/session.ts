/**
 * Session controller: orchestrates decode → prepare (worker) → analyze (worker)
 * for a newly loaded file and writes progress/results into the store.
 * Parameter tweaks on a loaded file go through services/live instead.
 * Components call these actions; they never touch the worker or AudioContext directly.
 */
import { copyChannels, decodeAudioFile, suspendAudioContext } from '../audio/decoder';
import { player } from '../audio/playback/engine';
import { ANALYSIS_SAMPLE_RATE, sanitizeParams } from '../dsp/analyze';
import { useStudio } from '../state/store';
import type { AnalysisStage } from '../types/audio';
import { AbortError, analysisClient } from './analysisClient';
import { fingerprintFile } from '../lib/fingerprint';
import { resetDocument } from './editing';
import { cancelLive } from './live';
import { exitLive } from './liveMic';
import { paramsForNewTake, resolvePendingProject } from './project';
import './transport'; // wires engine → store state sync

/** Share of the progress bar each phase of a fresh load occupies. */
const LOAD_SPANS = { decoding: [0, 0.08], resampling: [0.08, 0.14], analysis: [0.14, 1] } as const;

let session = 0;

const EMPTY_DOC = { doc: null, result: null, past: [], future: [], selection: [], savedDoc: null };

function setProgress(stage: AnalysisStage, value: number) {
  const prev = useStudio.getState().progress;
  useStudio.setState({
    progress: { stage, value: Math.max(prev?.value ?? 0, Math.min(1, value)), startedAt: prev?.startedAt ?? performance.now() },
  });
}

function fail(err: unknown, token: number) {
  if (token !== session) return;
  if (err instanceof AbortError) return;
  const message = err instanceof Error ? err.message : String(err);
  useStudio.setState({ status: 'error', error: message, progress: null });
}

export async function loadFile(file: File): Promise<void> {
  const token = ++session;
  if (useStudio.getState().view === 'live') exitLive(); // a dropped take goes to the piano roll
  cancelLive();
  analysisClient.cancelAll();
  player.unload();
  useStudio.setState({
    ...EMPTY_DOC,
    loop: null,
    loopEnabled: false,
    transpose: 0,
    status: 'loading',
    audio: null,
    error: null,
    progress: { stage: 'decoding', value: 0.01, startedAt: performance.now() },
  });

  try {
    const fingerprint = fingerprintFile(file).catch(() => null);
    const { buffer, nativeSampleRate } = await decodeAudioFile(file);
    if (token !== session) return;
    setProgress('decoding', LOAD_SPANS.decoding[1]);
    player.load(buffer, file);
    player.setRate(useStudio.getState().playbackRate);

    const channels = await copyChannels(buffer);
    if (token !== session) return;
    const [r0, r1] = LOAD_SPANS.resampling;
    const prepared = await analysisClient.prepare(channels, buffer.sampleRate, ANALYSIS_SAMPLE_RATE, (_s, f) =>
      setProgress('resampling', r0 + (r1 - r0) * f),
    );
    if (token !== session) return;

    const fp = await fingerprint;
    if (token !== session) return;
    useStudio.setState({
      status: 'analyzing',
      audio: {
        fingerprint: fp,
        fileName: file.name,
        fileSizeBytes: file.size,
        sourceSampleRate: nativeSampleRate ?? buffer.sampleRate,
        sourceRateKnown: nativeSampleRate !== null,
        decodedSampleRate: buffer.sampleRate,
        sourceChannels: buffer.numberOfChannels,
        duration: buffer.duration,
        pcm: prepared.pcm,
        analysisSampleRate: prepared.sampleRate,
        peaks: prepared.peaks,
      },
    });

    // A project waiting for this take brings its own detection settings.
    const audio = useStudio.getState().audio!;
    const params = paramsForNewTake(audio) ?? useStudio.getState().params;
    const clean = sanitizeParams(params, prepared.sampleRate);
    const [a0, a1] = LOAD_SPANS.analysis;
    const result = await analysisClient.analyze(prepared.pcm, prepared.sampleRate, clean, (stage, f) => {
      if (token === session) setProgress(stage, a0 + (a1 - a0) * f);
    });
    if (token !== session) return;
    resetDocument(result);
    useStudio.setState({ status: 'ready', params: clean, progress: null });
    resolvePendingProject(result);
  } catch (err) {
    fail(err, token);
  }
}

/** Abort the initial analysis of a file. */
export function cancelAnalysis(): void {
  session++;
  cancelLive();
  analysisClient.cancelAll();
  const { result, audio } = useStudio.getState();
  if (result && audio) useStudio.setState({ status: 'ready', progress: null });
  else closeSession();
}

export function closeSession(): void {
  session++;
  cancelLive();
  analysisClient.cancelAll();
  player.unload();
  suspendAudioContext();
  useStudio.setState({ ...EMPTY_DOC, loop: null, loopEnabled: false, transpose: 0, status: 'idle', audio: null, progress: null, error: null });
}
