/**
 * Project save/open. Saving writes the annotation work as JSON. Opening
 * rebuilds it on top of an analysis of the same audio: right away when that
 * take is loaded, or when the matching file is opened next.
 */
import { sanitizeParams } from '../dsp/analyze';
import { midiToNoteName } from '../dsp/pitch';
import {
  createProject,
  docFromProject,
  matchAudio,
  parseProject,
  ProjectError,
  projectFileName,
  sameParams,
  type ContourProject,
  type ProjectSettings,
} from '../export/project';
import { downloadBlob } from '../lib/download';
import { formatDuration } from '../lib/format';
import { useStudio } from '../state/store';
import type { AnalysisResult } from '../types/audio';
import { AbortError, analysisClient } from './analysisClient';
import { commitDoc } from './editing';
import { cancelLive } from './live';
import { notify } from './notify';
import { setLoop } from './transport';

export function currentSettings(): ProjectSettings {
  const s = useStudio.getState();
  return {
    vocalCeilingMidi: s.vocalCeilingMidi,
    transpose: s.transpose,
    labelMode: s.labelMode,
    solfegeDo: s.solfegeDo,
    showContour: s.showContour,
    loop: s.loop ? { start: s.loop.start, end: s.loop.end, enabled: s.loopEnabled } : null,
  };
}

/** Downloads `<take>.contour.json`. Returns false when there is nothing to save. */
export function saveProject(): boolean {
  const s = useStudio.getState();
  if (!s.audio || !s.doc) return false;
  const project = createProject(s.audio, s.doc, currentSettings());
  const json = JSON.stringify(project, null, 1);
  const name = projectFileName(s.audio.fileName);
  downloadBlob(new Blob([json], { type: 'application/json' }), name);
  useStudio.setState({ savedDoc: s.doc });
  notify(`Saved ${name} (${project.annotations.notes.length} notes, ${(json.length / 1024).toFixed(1)} KB)`, 'success');
  return true;
}

export async function openProjectFile(file: File): Promise<void> {
  let project: ContourProject;
  try {
    project = parseProject(await file.text());
  } catch (err) {
    notify(err instanceof ProjectError ? err.message : `Couldn't read “${file.name}”.`, 'error');
    return;
  }
  const s = useStudio.getState();
  const n = project.annotations.notes.length;
  if (!s.audio || !s.doc || s.status !== 'ready') {
    useStudio.setState({ pendingProject: project });
    notify(`Project ready: open or drop “${project.source.fileName}” to restore its ${n} notes.`, 'info', 7000);
    return;
  }
  if (matchAudio(project, s.audio) === 'different') {
    const audio = s.audio;
    useStudio.setState({
      modal: {
        kind: 'confirm',
        title: 'Apply this project to a different take?',
        body:
          `The project was saved for “${project.source.fileName}” (${formatDuration(project.source.duration)}), ` +
          `but “${audio.fileName}” (${formatDuration(audio.duration)}) is loaded. Notes are placed by time, ` +
          `so they only line up with the same recording.`,
        confirmLabel: 'Apply anyway',
        secondaryLabel: 'Open its audio instead',
        onConfirm: () => void applyProjectToCurrent(project),
        onSecondary: () => {
          useStudio.setState({ pendingProject: project });
          notify(`Open or drop “${project.source.fileName}” to restore the project.`, 'info', 7000);
        },
      },
    });
    return;
  }
  await applyProjectToCurrent(project);
}

/**
 * Lays the project over the loaded take. If the project used other detection
 * settings, the take is re-analysed with them first (in the worker).
 */
export async function applyProjectToCurrent(project: ContourProject): Promise<void> {
  const s = useStudio.getState();
  const audio = s.audio;
  if (!audio) return;
  const params = sanitizeParams(project.analysis.params, audio.analysisSampleRate);
  let result: AnalysisResult | null = s.result;
  if (!result || !sameParams(result.params, params)) {
    cancelLive();
    useStudio.setState({ live: { pending: false, running: true, progress: 0, segmentOnly: false }, params: { ...params } });
    try {
      result = await analysisClient.analyze(audio.pcm, audio.analysisSampleRate, params, (_stage, f) =>
        useStudio.setState((st) => ({ live: { ...st.live, progress: f } })),
      );
    } catch (err) {
      useStudio.setState((st) => ({ live: { ...st.live, running: false, progress: 0 } }));
      if (!(err instanceof AbortError)) notify(`Couldn't re-analyse for the project: ${err instanceof Error ? err.message : err}`, 'error');
      return;
    }
    useStudio.setState((st) => ({ live: { ...st.live, running: false, progress: 0 } }));
    if (useStudio.getState().audio !== audio) return; // another file was loaded meanwhile
  }
  applyProjectDoc(project, result);
}

/** Commits the project's notes over `result` (undoable) and restores its settings. */
export function applyProjectDoc(project: ContourProject, result: AnalysisResult): void {
  let built: ReturnType<typeof docFromProject>;
  try {
    built = docFromProject(project, result);
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err), 'error');
    return;
  }
  const { doc, warnings } = built;
  commitDoc(doc, []);
  const st = project.settings;
  const audio = useStudio.getState().audio;
  useStudio.setState({
    params: { ...result.params },
    vocalCeilingMidi: st.vocalCeilingMidi,
    transpose: st.transpose,
    labelMode: st.labelMode,
    solfegeDo: st.solfegeDo,
    showContour: st.showContour,
    savedDoc: doc,
    pendingProject: null,
  });
  if (st.loop && audio && st.loop.start < audio.duration) setLoop({ start: st.loop.start, end: Math.min(st.loop.end, audio.duration) }, st.loop.enabled);
  notify(`Opened project: ${doc.notes.length} notes · ceiling ${midiToNoteName(st.vocalCeilingMidi)}${st.transpose ? ` · ${st.transpose > 0 ? '+' : ''}${st.transpose} st` : ''}`, 'success');
  warnings.forEach((w) => notify(w, 'info', 8000));
}

/**
 * Called by the session once a new take has been analysed. Applies a pending
 * project that matches it, or asks when it doesn't.
 */
export function resolvePendingProject(result: AnalysisResult): void {
  const { pendingProject: p, audio } = useStudio.getState();
  if (!p || !audio) return;
  if (matchAudio(p, audio) !== 'different') {
    applyProjectDoc(p, result);
    return;
  }
  useStudio.setState({
    modal: {
      kind: 'confirm',
      title: `Apply “${p.source.fileName}” project to this take?`,
      body: `A project for “${p.source.fileName}” is waiting, but this is “${audio.fileName}”. Notes are placed by time, so they only line up with the same recording.`,
      confirmLabel: 'Apply anyway',
      secondaryLabel: 'Discard project',
      onConfirm: () => void applyProjectToCurrent(p),
      onSecondary: () => useStudio.setState({ pendingProject: null }),
    },
  });
}

/** Detection params a fresh load should use: the pending project's, when it matches the file. */
export function paramsForNewTake(audio: Parameters<typeof matchAudio>[1]) {
  const p = useStudio.getState().pendingProject;
  return p && matchAudio(p, audio) !== 'different' ? p.analysis.params : null;
}
