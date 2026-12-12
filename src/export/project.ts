import { DEFAULT_PARAMS } from '../dsp/analyze';
import { midiToNoteName } from '../dsp/pitch';
import { MIDI_CEIL, MIDI_FLOOR, type Doc, type EditNote, type FrameShift } from '../editing/document';
import type { LabelMode } from '../roll/renderer';
import type { AnalysisParams, AnalysisResult, LoadedAudio } from '../types/audio';

/**
 * Project files: the user's annotation work as a small JSON document.
 *
 * A project stores what can't be recomputed: the detection settings, the
 * edited note list (with octave corrections and deleted ranges), the vocal
 * ceiling, the transposition, the display options and the loop. It does not
 * store audio or the pitch contour. Re-running the deterministic analysis on
 * the same audio with the saved settings rebuilds the contour, and the edits
 * are then laid back on top. A 3-minute take with a few hundred notes saves as
 * a few tens of KB.
 */

export const PROJECT_FORMAT = 'contour-project';
export const PROJECT_VERSION = 1;
export const PROJECT_SUFFIX = '.contour.json';

export interface ProjectNote {
  id: string;
  /** Seconds. */
  start: number;
  end: number;
  midi: number;
  /** Mean offset from `midi` in cents. */
  cents: number;
  /** Inclusive contour frame range. */
  frames: [number, number];
  confidence: number;
  /** Octave corrections: [firstFrame, lastFrame, semitones]. */
  shifts: [number, number, number][];
}

export interface ProjectSettings {
  vocalCeilingMidi: number;
  transpose: number;
  labelMode: LabelMode;
  solfegeDo: number | 'auto';
  showContour: boolean;
  loop: { start: number; end: number; enabled: boolean } | null;
}

export interface ContourProject {
  format: typeof PROJECT_FORMAT;
  version: number;
  savedAt: string;
  app: string;
  source: {
    fileName: string;
    fileSizeBytes: number;
    duration: number;
    sampleRate: number;
    channels: number;
    fingerprint: string | null;
  };
  analysis: {
    params: AnalysisParams;
    analysisSampleRate: number;
    hopSeconds: number;
    frameCount: number;
  };
  settings: ProjectSettings;
  annotations: {
    /** Name of the last change (shown in the undo tooltip after opening). */
    label: string;
    notes: ProjectNote[];
    hidden: [number, number][];
  };
}

export class ProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectError';
  }
}

const r = (v: number, d: number) => {
  const p = 10 ** d;
  return Math.round(v * p) / p;
};

export function projectFileName(audioName: string): string {
  return `${audioName.replace(/\.[^.]+$/, '') || 'take'}${PROJECT_SUFFIX}`;
}

export function createProject(audio: LoadedAudio, doc: Doc, settings: ProjectSettings, savedAt = new Date()): ContourProject {
  const { track, params } = doc.result;
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: savedAt.toISOString(),
    app: 'Contour · Vocal Pitch Lab',
    source: {
      fileName: audio.fileName,
      fileSizeBytes: audio.fileSizeBytes,
      duration: r(audio.duration, 6),
      sampleRate: audio.sourceSampleRate,
      channels: audio.sourceChannels,
      fingerprint: audio.fingerprint ?? null,
    },
    analysis: {
      params: { ...params },
      analysisSampleRate: audio.analysisSampleRate,
      hopSeconds: track.hopSeconds,
      frameCount: track.length,
    },
    settings: {
      ...settings,
      loop: settings.loop ? { start: r(settings.loop.start, 5), end: r(settings.loop.end, 5), enabled: settings.loop.enabled } : null,
    },
    annotations: {
      label: doc.label,
      notes: doc.notes.map((n) => ({
        id: n.id,
        start: r(n.startTime, 5),
        end: r(n.endTime, 5),
        midi: n.midiNote,
        cents: r(n.avgCentsOffset, 1),
        frames: [n.frameStart, n.frameEnd],
        confidence: r(n.meanConfidence, 3),
        shifts: n.shifts.map((s) => [s.a, s.b, s.shift]),
      })),
      hidden: doc.hidden.map(([a, b]) => [a, b]),
    },
  };
}

// ── parsing / validation ─────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);

function need<T>(ok: boolean, value: T, what: string): T {
  if (!ok) throw new ProjectError(`This project file is damaged: ${what}.`);
  return value;
}

const LABEL_MODES: LabelMode[] = ['note', 'solfege', 'midi'];

/** Parses and validates a project file. Throws ProjectError with a readable message. */
export function parseProject(text: string): ContourProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectError("This file isn't valid JSON, so it can't be a Contour project.");
  }
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) {
    if (isObj(raw) && raw.format === 'contour-pitch-analysis') {
      throw new ProjectError('This is an analysis data export, not a project. Save projects with Ctrl/⌘+S or Export → Project.');
    }
    throw new ProjectError("This JSON file isn't a Contour project.");
  }
  if (!isInt(raw.version) || raw.version < 1) throw new ProjectError('This project file has no valid version number.');
  if (raw.version > PROJECT_VERSION) {
    throw new ProjectError(`This project was saved by a newer version of Contour (format v${raw.version}). Update the app to open it.`);
  }

  const src = need(isObj(raw.source), raw.source as Obj, 'missing source information');
  const source: ContourProject['source'] = {
    fileName: need(typeof src.fileName === 'string', String(src.fileName), 'bad source file name'),
    fileSizeBytes: need(isNum(src.fileSizeBytes) && src.fileSizeBytes >= 0, src.fileSizeBytes as number, 'bad source size'),
    duration: need(isNum(src.duration) && src.duration > 0, src.duration as number, 'bad source duration'),
    sampleRate: isNum(src.sampleRate) ? src.sampleRate : 0,
    channels: isInt(src.channels) ? src.channels : 1,
    fingerprint: typeof src.fingerprint === 'string' ? src.fingerprint : null,
  };

  const an = need(isObj(raw.analysis), raw.analysis as Obj, 'missing analysis settings');
  const p = need(isObj(an.params), an.params as Obj, 'missing detection parameters');
  const params = { ...DEFAULT_PARAMS };
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof AnalysisParams)[]) {
    if (p[k] !== undefined) params[k] = need(isNum(p[k]), p[k] as number, `bad parameter “${k}”`);
  }
  const analysis: ContourProject['analysis'] = {
    params,
    analysisSampleRate: need(isNum(an.analysisSampleRate) && an.analysisSampleRate > 0, an.analysisSampleRate as number, 'bad analysis rate'),
    hopSeconds: need(isNum(an.hopSeconds) && an.hopSeconds > 0, an.hopSeconds as number, 'bad hop'),
    frameCount: need(isInt(an.frameCount) && an.frameCount >= 0, an.frameCount as number, 'bad frame count'),
  };

  const st = isObj(raw.settings) ? raw.settings : {};
  const loopRaw = st.loop;
  const settings: ProjectSettings = {
    vocalCeilingMidi: isNum(st.vocalCeilingMidi) ? Math.max(36, Math.min(96, Math.round(st.vocalCeilingMidi))) : 68,
    transpose: isNum(st.transpose) ? Math.max(-6, Math.min(6, Math.round(st.transpose))) : 0,
    labelMode: LABEL_MODES.includes(st.labelMode as LabelMode) ? (st.labelMode as LabelMode) : 'note',
    solfegeDo: isInt(st.solfegeDo) && st.solfegeDo >= 0 && st.solfegeDo < 12 ? st.solfegeDo : 'auto',
    showContour: typeof st.showContour === 'boolean' ? st.showContour : true,
    loop:
      isObj(loopRaw) && isNum(loopRaw.start) && isNum(loopRaw.end) && loopRaw.end > loopRaw.start
        ? { start: loopRaw.start, end: loopRaw.end, enabled: loopRaw.enabled === true }
        : null,
  };

  const ann = need(isObj(raw.annotations), raw.annotations as Obj, 'missing annotations');
  const notesRaw = need(Array.isArray(ann.notes), ann.notes as unknown[], 'missing note list');
  if (notesRaw.length > 200_000) throw new ProjectError('This project has an implausible number of notes.');
  const notes: ProjectNote[] = notesRaw.map((nr, i) => {
    const n = need(isObj(nr), nr as Obj, `note ${i + 1} is not an object`);
    const frames = need(Array.isArray(n.frames) && n.frames.length === 2 && isInt(n.frames[0]) && isInt(n.frames[1]), n.frames as [number, number], `note ${i + 1} has bad frames`);
    const shifts = Array.isArray(n.shifts)
      ? (n.shifts as unknown[]).filter(
          (s): s is [number, number, number] =>
            Array.isArray(s) && s.length === 3 && isInt(s[0]) && isInt(s[1]) && isInt(s[2]) && s[0] <= s[1] && s[2] % 12 === 0 && Math.abs(s[2]) <= 48,
        )
      : [];
    return {
      id: typeof n.id === 'string' && n.id ? n.id : `p${i}`,
      start: need(isNum(n.start), n.start as number, `note ${i + 1} has a bad start time`),
      end: need(isNum(n.end), n.end as number, `note ${i + 1} has a bad end time`),
      midi: need(isInt(n.midi) && n.midi >= 0 && n.midi <= 127, n.midi as number, `note ${i + 1} has a bad pitch`),
      cents: isNum(n.cents) ? n.cents : 0,
      frames,
      confidence: isNum(n.confidence) ? n.confidence : 0,
      shifts,
    };
  });
  const hidden = Array.isArray(ann.hidden)
    ? (ann.hidden as unknown[]).filter((h): h is [number, number] => Array.isArray(h) && h.length === 2 && isInt(h[0]) && isInt(h[1]) && h[0] <= h[1])
    : [];

  return {
    format: PROJECT_FORMAT,
    version: raw.version,
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
    app: typeof raw.app === 'string' ? raw.app : '',
    source,
    analysis,
    settings,
    annotations: { label: typeof ann.label === 'string' ? ann.label : 'Edits', notes, hidden },
  };
}

// ── matching and restoring ───────────────────────────────────────────────────

export type AudioMatch = 'same' | 'likely' | 'different';

/** Is `audio` the take this project was made from? */
export function matchAudio(p: ContourProject, audio: Pick<LoadedAudio, 'fileName' | 'fileSizeBytes' | 'duration' | 'fingerprint'>): AudioMatch {
  if (p.source.fingerprint && audio.fingerprint) {
    if (p.source.fingerprint === audio.fingerprint) return 'same';
  }
  const sameLength = Math.abs(p.source.duration - audio.duration) < 0.05;
  if (p.source.fileName === audio.fileName && p.source.fileSizeBytes === audio.fileSizeBytes && sameLength) return 'likely';
  return 'different';
}

/**
 * Rebuilds the edited document on top of a fresh analysis of the same audio.
 * Everything is clamped to the new contour, so even a slightly different
 * decode (another browser's MP3 decoder, say) can't produce invalid state.
 */
export function docFromProject(p: ContourProject, result: AnalysisResult): { doc: Doc; warnings: string[] } {
  const len = result.track.length;
  const warnings: string[] = [];
  if (len === 0) throw new ProjectError('The audio has no analysable frames.');
  if (Math.abs(len - p.analysis.frameCount) > 2) {
    warnings.push(
      `The contour has ${len} frames; the project was saved with ${p.analysis.frameCount}. The audio may have been decoded differently, so check the notes.`,
    );
  }
  const clampF = (v: number) => Math.min(len - 1, Math.max(0, v));
  const ids = new Set<string>();
  let dropped = 0;
  const notes: EditNote[] = [];
  for (const n of [...p.annotations.notes].sort((a, b) => a.start - b.start)) {
    const a = clampF(n.frames[0]);
    const b = clampF(n.frames[1]);
    if (!(n.end > n.start) || b < a || n.start > result.track.time[len - 1] + 1) {
      dropped++;
      continue;
    }
    let id = n.id;
    while (ids.has(id)) id = `${n.id}_${ids.size}`;
    ids.add(id);
    const midiNote = Math.min(MIDI_CEIL, Math.max(MIDI_FLOOR, n.midi));
    const shifts: FrameShift[] = n.shifts
      .map(([sa, sb, shift]) => ({ a: clampF(sa), b: clampF(sb), shift }))
      .filter((s) => s.b >= s.a);
    notes.push({
      id,
      startTime: n.start,
      endTime: n.end,
      midiNote,
      noteName: midiToNoteName(midiNote),
      avgCentsOffset: n.cents,
      frameStart: a,
      frameEnd: b,
      meanConfidence: n.confidence,
      shifts: shifts.length ? shifts : [{ a, b, shift: 0 }],
    });
  }
  if (dropped) warnings.push(`${dropped} note${dropped === 1 ? '' : 's'} fell outside this audio and were skipped.`);
  const hidden = p.annotations.hidden
    .map(([a, b]) => [clampF(a), clampF(b)] as [number, number])
    .filter(([a, b]) => b >= a);
  return { doc: { result, notes, hidden, label: 'Open project' }, warnings };
}

/** True when two parameter sets would produce the same analysis. */
export function sameParams(a: AnalysisParams, b: AnalysisParams): boolean {
  return (Object.keys(DEFAULT_PARAMS) as (keyof AnalysisParams)[]).every((k) => Math.abs(a[k] - b[k]) < 1e-9);
}
