/**
 * Export actions. Everything is produced in the tab and saved through a
 * temporary object URL (see lib/download), so nothing leaves the machine.
 */
import { buildMidiExport, fileStem, type MidiExportOptions } from '../export/midiExport';
import { renderRollImage, type ImageRange, type RollImageInput, type RollImageOptions } from '../export/rollImage';
import { downloadBlob } from '../lib/download';
import { exportAnalysisJson } from '../lib/export';
import { formatBytes } from '../lib/format';
import { viewport } from '../roll/viewport';
import { useStudio, type ExportTab } from '../state/store';
import { currentDisplayModel } from './editing';
import { notify } from './notify';

export function openExport(tab?: ExportTab): void {
  const s = useStudio.getState();
  if (!s.doc || !s.audio) {
    notify('Load a take first. There is nothing to export yet.', 'info');
    return;
  }
  useStudio.setState({ modal: { kind: 'export', tab: tab ?? lastTab } });
}

let lastTab: ExportTab = 'png';
export function rememberExportTab(tab: ExportTab): void {
  lastTab = tab;
}

/** Inputs for the image painter from the current session. */
export function imageInput(range: ImageRange): RollImageInput | null {
  const s = useStudio.getState();
  const model = currentDisplayModel();
  if (!model || !s.audio) return null;
  const dur = s.audio.duration;
  let t0 = 0;
  let t1 = dur;
  if (range === 'view') {
    t0 = Math.max(0, viewport.current.t0);
    t1 = Math.min(dur, viewport.current.t1);
  } else if (range === 'loop' && s.loop) {
    t0 = s.loop.start;
    t1 = s.loop.end;
  }
  if (t1 - t0 < 0.05) {
    t0 = 0;
    t1 = dur;
  }
  return {
    model,
    ceiling: s.vocalCeilingMidi,
    labelMode: s.labelMode,
    doPc: s.solfegeDo === 'auto' ? (model.key?.doPc ?? 0) : s.solfegeDo,
    fileName: s.audio.fileName,
    duration: dur,
    t0,
    t1,
    exportedAt: new Date(),
  };
}

export async function exportImage(opts: RollImageOptions): Promise<boolean> {
  const input = imageInput(opts.range);
  if (!input) return false;
  try {
    const img = await renderRollImage(input, opts);
    const suffix = opts.range === 'all' ? '' : opts.range === 'loop' ? '_loop' : '_view';
    const name = `${fileStem(input.fileName)}${suffix}.png`;
    downloadBlob(img.blob, name);
    notify(`Saved ${name} (${img.width} × ${img.height} px, ${formatBytes(img.blob.size)})`, 'success');
    return true;
  } catch (err) {
    notify(`Couldn't render the image: ${err instanceof Error ? err.message : err}`, 'error');
    return false;
  }
}

export function exportMidi(opts: MidiExportOptions): boolean {
  const s = useStudio.getState();
  const model = currentDisplayModel();
  if (!model || !s.audio) return false;
  const out = buildMidiExport(model, opts, { fileName: s.audio.fileName, ceiling: s.vocalCeilingMidi });
  downloadBlob(new Blob([out.bytes as BlobPart], { type: 'audio/midi' }), out.fileName);
  notify(`Saved ${out.fileName} (${out.noteCount} notes${out.bendCount ? `, ${out.bendCount} bends` : ''}, ${formatBytes(out.bytes.length)})`, 'success');
  return true;
}

export function exportData(): boolean {
  const s = useStudio.getState();
  const model = currentDisplayModel();
  if (!model || !s.audio) return false;
  exportAnalysisJson(s.audio, model, s.vocalCeilingMidi);
  notify('Saved the analysis data (.pitch.json)', 'success');
  return true;
}
