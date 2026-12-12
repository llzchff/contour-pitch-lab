/**
 * Editing actions: document history (undo/redo), selection and transposition.
 * History entries are whole immutable documents, so a re-analysis is undoable
 * exactly like a note edit.
 */
import { useMemo } from 'react';
import { applyEdit, docFromResult, mergeableRuns, type Doc, type EditKind } from '../editing/document';
import { buildDisplayModel, type DisplayModel } from '../editing/model';
import { useStudio, type StudioState } from '../state/store';
import type { AnalysisResult } from '../types/audio';

const HISTORY_LIMIT = 150;
/**
 * Each re-analysis in the history pins a full pitch track (5 Float32Arrays).
 * Past this many bytes of distinct tracks, the oldest undo steps are dropped,
 * so a long slider session on a long take can't grow memory without bound.
 */
export const HISTORY_TRACK_BUDGET = 96 * 1024 * 1024;

function trackBytes(doc: Doc): number {
  const t = doc.result.track;
  return t.time.byteLength + t.freq.byteLength + t.midi.byteLength + t.confidence.byteLength + t.rmsDb.byteLength;
}

/** Trims the oldest entries of `past` until the distinct tracks it pins fit the budget. */
export function trimHistory(past: Doc[], current: Doc | null, future: Doc[], budget = HISTORY_TRACK_BUDGET): Doc[] {
  const pinned = (docs: Doc[]) => {
    const seen = new Set<unknown>();
    let bytes = 0;
    for (const d of docs) {
      if (seen.has(d.result.track)) continue;
      seen.add(d.result.track);
      bytes += trackBytes(d);
    }
    return bytes;
  };
  let start = 0;
  const keep = [...(current ? [current] : []), ...future];
  while (start < past.length && pinned([...past.slice(start), ...keep]) > budget) start++;
  return start ? past.slice(start) : past;
}

/** Called before undo/redo (live re-analysis registers its cancel here). */
let beforeHistoryNav: () => void = () => {};
export function onHistoryNavigate(fn: () => void): void {
  beforeHistoryNav = fn;
}

function prune(selection: string[], doc: Doc): string[] {
  if (!selection.length) return selection;
  const ids = new Set(doc.notes.map((n) => n.id));
  return selection.filter((id) => ids.has(id));
}

/** Start a fresh history for a newly analysed file. */
export function resetDocument(result: AnalysisResult): void {
  const doc = docFromResult(result);
  useStudio.setState({ doc, result, past: [], future: [], selection: [], savedDoc: doc });
}

/** Make `next` current, pushing the old document onto the undo stack. */
export function commitDoc(next: Doc, selection?: string[]): void {
  const s = useStudio.getState();
  const pushed = s.doc ? [...s.past, s.doc].slice(-HISTORY_LIMIT) : s.past;
  const past = next.result !== s.doc?.result ? trimHistory(pushed, next, []) : pushed;
  useStudio.setState({ doc: next, result: next.result, past, future: [], selection: selection ?? prune(s.selection, next) });
}

/** Restore a document; when it belongs to another analysis, its params come back too. */
function restore(doc: Doc, past: Doc[], future: Doc[]): void {
  const s = useStudio.getState();
  const patch: Partial<StudioState> = { doc, result: doc.result, past, future, selection: prune(s.selection, doc) };
  if (doc.result !== s.result) patch.params = { ...doc.result.params };
  useStudio.setState(patch);
}

export function undo(): void {
  const s = useStudio.getState();
  if (!s.doc || !s.past.length) return;
  beforeHistoryNav();
  restore(s.past[s.past.length - 1], s.past.slice(0, -1), [s.doc, ...s.future]);
}

export function redo(): void {
  const s = useStudio.getState();
  if (!s.doc || !s.future.length) return;
  beforeHistoryNav();
  restore(s.future[0], [...s.past, s.doc].slice(-HISTORY_LIMIT), s.future.slice(1));
}

export function edit(kind: EditKind): boolean {
  const s = useStudio.getState();
  if (!s.doc || !s.selection.length) return false;
  const r = applyEdit(s.doc, kind, new Set(s.selection));
  if (!r) return false;
  commitDoc(r.doc, r.selection);
  return true;
}

export function canMerge(s: Pick<StudioState, 'doc' | 'selection'>): boolean {
  return !!s.doc && s.selection.length > 1 && mergeableRuns(s.doc, new Set(s.selection)).length > 0;
}

/** Number of note edits made on top of the current analysis. */
export function editsOnCurrentAnalysis(s: Pick<StudioState, 'doc' | 'past'>): number {
  if (!s.doc) return 0;
  let n = 0;
  for (let i = s.past.length - 1; i >= 0 && s.past[i].result === s.doc.result; i--) n++;
  return n;
}

// ── selection ───────────────────────────────────────────────────────────────

export type SelectMode = 'replace' | 'add' | 'toggle';

export function selectNotes(ids: string[], mode: SelectMode = 'replace'): void {
  const cur = useStudio.getState().selection;
  let next: string[];
  if (mode === 'replace') next = [...new Set(ids)];
  else if (mode === 'add') next = [...new Set([...cur, ...ids])];
  else {
    const set = new Set(cur);
    ids.forEach((id) => (set.has(id) ? set.delete(id) : set.add(id)));
    next = [...set];
  }
  if (next.length === cur.length && next.every((id, i) => id === cur[i])) return;
  useStudio.setState({ selection: next });
}

export function selectAll(): void {
  const doc = useStudio.getState().doc;
  if (doc) useStudio.setState({ selection: doc.notes.map((n) => n.id) });
}

export function clearSelection(): void {
  if (useStudio.getState().selection.length) useStudio.setState({ selection: [] });
}

// ── display model ───────────────────────────────────────────────────────────

/** Edited, transposed view of the current document (memoised). */
export function useDisplayModel(): DisplayModel | null {
  const doc = useStudio((s) => s.doc);
  const transpose = useStudio((s) => s.transpose);
  return useMemo(() => (doc ? buildDisplayModel(doc, transpose) : null), [doc, transpose]);
}

export function currentDisplayModel(): DisplayModel | null {
  const { doc, transpose } = useStudio.getState();
  return doc ? buildDisplayModel(doc, transpose) : null;
}
