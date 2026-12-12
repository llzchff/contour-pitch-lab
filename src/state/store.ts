import { create } from 'zustand';
import { DEFAULT_PARAMS } from '../dsp/analyze';
import type { LoopRegion } from '../audio/playback/loopMath';
import { isPristine, type Doc } from '../editing/document';
import type { ContourProject } from '../export/project';
import type { LiveResponse } from '../live/liveRenderer';
import type { MicStatus, Sensitivity } from '../live/micPitch';
import type { LabelMode } from '../roll/renderer';
import type { AnalysisParams, AnalysisResult, AnalysisStage, LoadedAudio } from '../types/audio';

export type SessionStatus = 'idle' | 'loading' | 'analyzing' | 'ready' | 'error';

export interface LiveSettings {
  response: LiveResponse;
  trailSeconds: number;
  follow: boolean;
  /** A4 reference, Hz. */
  a4: number;
  sensitivity: Sensitivity;
  deviceId: string | null;
}

export type ExportTab = 'png' | 'midi' | 'project' | 'data';

export interface ConfirmRequest {
  kind: 'confirm';
  title: string;
  body: string;
  confirmLabel: string;
  tone?: 'danger' | 'default';
  /** Optional third button (e.g. "Save project first"). */
  secondaryLabel?: string;
  onConfirm: () => void;
  onSecondary?: () => void;
  onCancel?: () => void;
}

export type ModalState = { kind: 'shortcuts' } | { kind: 'export'; tab: ExportTab } | ConfirmRequest;

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

export interface ProgressState {
  stage: AnalysisStage;
  /** 0..1 across the whole job. */
  value: number;
  startedAt: number;
}

export interface StudioState {
  status: SessionStatus;
  audio: LoadedAudio | null;
  result: AnalysisResult | null;
  /** Params being edited in the inspector (may differ from result.params). */
  params: AnalysisParams;
  progress: ProgressState | null;
  error: string | null;
  /** Highest comfortable note; anything above is flagged crimson. */
  vocalCeilingMidi: number;
  inspectorOpen: boolean;
  isPlaying: boolean;

  // Phase 2 — piano roll & transport
  view: 'roll' | 'summary' | 'live';
  /** Where the live view returns to. */
  prevView: 'roll' | 'summary';
  labelMode: LabelMode;
  /** Movable-do tonic pitch class, or 'auto' to use the detected key. */
  solfegeDo: number | 'auto';
  followPlayhead: boolean;
  showContour: boolean;
  /** Piano roll: horizontal line at the sung pitch under the playhead. */
  showPitchLine: boolean;
  togglePitchLine: () => void;
  playbackRate: number;
  loop: LoopRegion | null;
  loopEnabled: boolean;
  /** False if varispeed had to fall back to pitch-shifting playback. */
  pitchPreserved: boolean;

  // Phase 3 — editing, transposition, live re-analysis
  /** Current annotation document (result + edited notes). `result` mirrors doc.result. */
  doc: Doc | null;
  /** Undo / redo stacks of whole documents (edits and re-analyses). */
  past: Doc[];
  future: Doc[];
  /** Selected note ids. */
  selection: string[];
  /** Display transposition in semitones (−6…+6). */
  transpose: number;
  /** Live re-analysis: a change is waiting for the debounce or running in the worker. */
  live: { pending: boolean; running: boolean; progress: number; segmentOnly: boolean };

  // Phase 4 — export, projects, overlays
  modal: ModalState | null;
  toasts: Toast[];
  /** A project opened before its audio: applied when the matching take loads. */
  pendingProject: ContourProject | null;
  /** The document as last saved or opened; anything else counts as unsaved work. */
  savedDoc: Doc | null;

  setParams: (patch: Partial<AnalysisParams>) => void;
  resetParams: () => void;
  setVocalCeiling: (midi: number) => void;
  toggleInspector: () => void;
  setView: (view: 'roll' | 'summary' | 'live') => void;

  // Live pitch (microphone)
  liveSettings: LiveSettings;
  setLive: (patch: Partial<LiveSettings>) => void;
  mic: { status: MicStatus; error: string | null; label: string | null };
  setLabelMode: (mode: LabelMode) => void;
  setSolfegeDo: (pc: number | 'auto') => void;
  setFollow: (on: boolean) => void;
  toggleContour: () => void;
  setTranspose: (semitones: number) => void;
}

export const DEFAULT_CEILING_MIDI = 68; // G#4

export const useStudio = create<StudioState>()((set) => ({
  status: 'idle',
  audio: null,
  result: null,
  params: { ...DEFAULT_PARAMS },
  progress: null,
  error: null,
  vocalCeilingMidi: DEFAULT_CEILING_MIDI,
  inspectorOpen: true,
  isPlaying: false,
  view: 'roll',
  prevView: 'roll',
  liveSettings: { response: 'smooth', trailSeconds: 10, follow: true, a4: 440, sensitivity: 'medium', deviceId: null },
  setLive: (patch) => set((s) => ({ liveSettings: { ...s.liveSettings, ...patch } })),
  mic: { status: 'off', error: null, label: null },
  labelMode: 'note',
  solfegeDo: 'auto',
  followPlayhead: true,
  showContour: true,
  showPitchLine: true,
  togglePitchLine: () => set((s) => ({ showPitchLine: !s.showPitchLine })),
  playbackRate: 1,
  loop: null,
  loopEnabled: false,
  pitchPreserved: true,
  doc: null,
  past: [],
  future: [],
  selection: [],
  transpose: 0,
  live: { pending: false, running: false, progress: 0, segmentOnly: false },
  modal: null,
  toasts: [],
  pendingProject: null,
  savedDoc: null,

  setParams: (patch) => set((s) => ({ params: { ...s.params, ...patch } })),
  resetParams: () => set({ params: { ...DEFAULT_PARAMS } }),
  setVocalCeiling: (midi) => set({ vocalCeilingMidi: Math.max(36, Math.min(96, Math.round(midi))) }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setView: (view) => set((s) => (view === 'live' && s.view !== 'live' ? { view, prevView: s.view } : { view })),
  setLabelMode: (labelMode) => set({ labelMode }),
  setSolfegeDo: (solfegeDo) => set({ solfegeDo }),
  setFollow: (followPlayhead) => set({ followPlayhead }),
  toggleContour: () => set((s) => ({ showContour: !s.showContour })),
  setTranspose: (t) => set({ transpose: Math.max(-6, Math.min(6, Math.round(t))) }),
}));

/** True when inspector params differ from those the current result was computed with. */
export function paramsDirty(s: Pick<StudioState, 'params' | 'result'>): boolean {
  if (!s.result) return false;
  const a = s.params;
  const b = s.result.params;
  return (Object.keys(a) as (keyof AnalysisParams)[]).some((k) => Math.abs(a[k] - b[k]) > 1e-9);
}

/**
 * True when there are note edits that are not in a saved project. A fresh
 * (re-)analysis with no edits is not "work": it is one slider move away.
 */
export function hasUnsavedWork(s: Pick<StudioState, 'doc' | 'savedDoc'>): boolean {
  return !!s.doc && s.doc !== s.savedDoc && !isPristine(s.doc);
}
