import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MICRO_NOTE_MS } from '../../editing/model';
import { buildMidiExport, DEFAULT_MIDI_OPTIONS, fileStem, MIDI_PROGRAMS, type MidiExportOptions } from '../../export/midiExport';
import { createProject, projectFileName } from '../../export/project';
import {
  DEFAULT_IMAGE_OPTIONS,
  IMAGE_SCALES,
  IMAGE_WIDTHS,
  layoutRollImage,
  paintRollImage,
  type RollImageOptions,
} from '../../export/rollImage';
import { formatBytes, formatDuration } from '../../lib/format';
import { MOD } from '../../lib/shortcuts';
import { useDisplayModel } from '../../services/editing';
import { exportData, exportImage, exportMidi, imageInput, rememberExportTab } from '../../services/exporter';
import { openFilePicker } from '../../services/filePicker';
import { closeModal } from '../../services/modal';
import { currentSettings, saveProject } from '../../services/project';
import { hasUnsavedWork, useStudio, type ExportTab } from '../../state/store';
import { Modal } from '../overlays/Modal';
import { Button, NumberField, Segmented, Switch } from '../ui/controls';
import { DataIcon, DownloadIcon, ImageIcon, MidiIcon, ProjectIcon } from '../ui/icons';

// Options persist while the app is open.
let imageOpts: RollImageOptions = { ...DEFAULT_IMAGE_OPTIONS };
let midiOpts: MidiExportOptions = { ...DEFAULT_MIDI_OPTIONS };

const TABS: { id: ExportTab; title: string; ext: string; icon: ReactNode }[] = [
  { id: 'png', title: 'Annotated image', ext: 'PNG', icon: <ImageIcon size={15} /> },
  { id: 'midi', title: 'MIDI file', ext: '.mid · Type 0', icon: <MidiIcon size={15} /> },
  { id: 'project', title: 'Project', ext: '.contour.json', icon: <ProjectIcon size={15} /> },
  { id: 'data', title: 'Analysis data', ext: '.pitch.json', icon: <DataIcon size={15} /> },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] text-ink-3">{label}</div>
      {children}
    </div>
  );
}

export function ExportDialog({ tab: initialTab }: { tab: ExportTab }) {
  const [tab, setTab] = useState<ExportTab>(initialTab);
  const [busy, setBusy] = useState(false);
  useEffect(() => rememberExportTab(tab), [tab]);

  const panes: Record<ExportTab, { body: ReactNode; file: string; info: string; action: () => Promise<boolean> | boolean; label: string }> = {
    png: useImagePane(),
    midi: useMidiPane(),
    project: useProjectPane(),
    data: useDataPane(),
  };
  const pane = panes[tab];

  const run = async () => {
    setBusy(true);
    try {
      if (await pane.action()) closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Export"
      subtitle="Files are built in this tab and saved straight to your downloads. Nothing is uploaded."
      width={900}
      footer={
        <>
          <div className="mr-auto min-w-0">
            <div className="readout truncate text-[12px] text-ink">{pane.file}</div>
            <div className="readout truncate text-[11px] text-ink-3">{pane.info}</div>
          </div>
          <Button variant="subtle" onClick={closeModal}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void run()} disabled={busy} data-autofocus>
            <DownloadIcon size={14} />
            {busy ? 'Rendering…' : pane.label}
          </Button>
        </>
      }
    >
      <div className="grid min-h-[420px] grid-cols-[208px_1fr]">
        <nav className="border-r border-line p-2" role="tablist" aria-orientation="vertical" aria-label="Export format">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`mb-1 flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                  active ? 'bg-raised text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)]' : 'text-ink-2 hover:bg-raised/60 hover:text-ink'
                }`}
              >
                <span className={active ? 'text-contour' : 'text-ink-3'}>{t.icon}</span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-medium">{t.title}</span>
                  <span className="readout block text-[10.5px] text-ink-3">{t.ext}</span>
                </span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0 p-5" role="tabpanel">
          {pane.body}
        </div>
      </div>
    </Modal>
  );
}

// ── PNG ──────────────────────────────────────────────────────────────────────

function useImagePane() {
  const [opts, setOpts] = useState(imageOpts);
  const set = (patch: Partial<RollImageOptions>) => setOpts((o) => (imageOpts = { ...o, ...patch }));
  const model = useDisplayModel();
  const loop = useStudio((s) => s.loop);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const labelMode = useStudio((s) => s.labelMode);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const effective = useMemo(() => (opts.range === 'loop' && !loop ? { ...opts, range: 'all' as const } : opts), [opts, loop]);
  const input = useMemo(() => imageInput(effective.range), [effective.range, model, ceiling, labelMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(() => (input ? layoutRollImage(input, effective) : null), [input, effective]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !layout || !input || !box.current) return;
    const cssW = box.current.clientWidth;
    const s = cssW / layout.width;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(layout.width * s * dpr);
    c.height = Math.round(layout.height * s * dpr);
    c.style.width = `${cssW}px`;
    c.style.height = `${Math.round(layout.height * s)}px`;
    const ctx = c.getContext('2d');
    if (ctx) paintRollImage(ctx, layout, input, effective, s * dpr);
  }, [layout, input, effective]);

  // Release the preview canvas's backing store when the dialog closes.
  useEffect(() => {
    const c = canvas.current;
    return () => {
      if (c) c.width = c.height = 0;
    };
  }, []);

  const reduced = layout && layout.scale < effective.scale;
  const stem = input ? fileStem(input.fileName) : 'take';
  return {
    label: 'Download PNG',
    file: `${stem}${effective.range === 'all' ? '' : effective.range === 'loop' ? '_loop' : '_view'}.png`,
    info: layout
      ? `${layout.deviceWidth} × ${layout.deviceHeight} px · ${layout.scale}× density${reduced ? ' (reduced to fit browser canvas limits)' : ''}`
      : '',
    action: () => exportImage(effective),
    body: (
      <div className="space-y-4">
        <div ref={box} className="overflow-hidden rounded-lg border border-line bg-obsidian">
          <canvas ref={canvas} className="block" aria-label="Preview of the exported image" />
        </div>
        <div className="grid grid-cols-2 gap-x-5 gap-y-3.5">
          <Field label="Range">
            <Segmented
              ariaLabel="Image range"
              value={effective.range}
              onChange={(range) => set({ range })}
              options={[
                { value: 'all', label: 'Whole take' },
                { value: 'view', label: 'Visible area' },
                { value: 'loop', label: 'Loop', disabled: !loop, title: loop ? undefined : 'Draw a loop on the ruler first' },
              ]}
            />
          </Field>
          <Field label="Width">
            <Segmented ariaLabel="Image width" value={opts.width} onChange={(width) => set({ width })} options={IMAGE_WIDTHS.map((w) => ({ value: w, label: String(w) }))} />
          </Field>
          <Field label="Pixel density">
            <Segmented ariaLabel="Pixel density" value={opts.scale} onChange={(scale) => set({ scale })} options={IMAGE_SCALES.map((s) => ({ value: s, label: `${s}×` }))} />
          </Field>
          <div className="space-y-2.5 pt-1">
            <Switch label="Song range header" checked={opts.header} onChange={(header) => set({ header })} />
            <Switch label="Pitch contour" checked={opts.contour} onChange={(contour) => set({ contour })} />
          </div>
        </div>
      </div>
    ),
  };
}

// ── MIDI ─────────────────────────────────────────────────────────────────────

function useMidiPane() {
  const [opts, setOpts] = useState(midiOpts);
  const set = (patch: Partial<MidiExportOptions>) => setOpts((o) => (midiOpts = { ...o, ...patch }));
  const model = useDisplayModel();
  const audio = useStudio((s) => s.audio);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const t = model?.transpose ?? 0;
  const effective = useMemo(() => (t === 0 ? { ...opts, transposed: true } : opts), [opts, t]);
  const built = useMemo(
    () => (model && audio ? buildMidiExport(model, effective, { fileName: audio.fileName, ceiling }) : null),
    [model, audio, effective, ceiling],
  );
  const micro = model ? model.notes.filter((n) => (n.endTime - n.startTime) * 1000 < MICRO_NOTE_MS).length : 0;
  const sign = t > 0 ? '+' : '−';

  return {
    label: 'Download MIDI',
    file: built?.fileName ?? 'take.mid',
    info: built ? `Type 0 · 480 PPQ · ${built.noteCount} notes${built.bendCount ? ` · ${built.bendCount} pitch bends` : ''} · ${formatBytes(built.bytes.length)}` : '',
    action: () => exportMidi(effective),
    body: (
      <div className="space-y-4">
        <p className="text-[12.5px] leading-relaxed text-ink-2">
          A Standard MIDI File of your cleaned-up notes, at their exact times. The tempo only sets the bar grid your DAW draws
          {built?.key ? (
            <>
              ; the key signature is <span className="readout text-ink">{built.key}</span>
            </>
          ) : null}
          .
        </p>
        <div className="grid grid-cols-2 gap-x-5 gap-y-3.5">
          <Field label="Pitches">
            <Segmented
              ariaLabel="Pitches"
              value={effective.transposed}
              onChange={(transposed) => set({ transposed })}
              options={[
                { value: true, label: t ? `As shown (${sign}${Math.abs(t)} st)` : 'As shown' },
                { value: false, label: 'As sung', disabled: t === 0, title: t === 0 ? 'Not transposed' : undefined },
              ]}
            />
          </Field>
          <Field label="Velocity">
            <Segmented
              ariaLabel="Velocity"
              value={opts.velocity}
              onChange={(velocity) => set({ velocity })}
              options={[
                { value: 'loudness', label: 'From loudness' },
                { value: 'fixed', label: 'Fixed 96' },
              ]}
            />
          </Field>
          <Field label="Instrument (General MIDI)">
            <select
              aria-label="Instrument"
              value={opts.program ?? 'none'}
              onChange={(e) => set({ program: e.target.value === 'none' ? null : Number(e.target.value) })}
              className="readout h-8 w-full rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink focus:border-contour/60 focus:outline-none"
            >
              {MIDI_PROGRAMS.map((p) => (
                <option key={p.label} value={p.value ?? 'none'}>
                  {p.label}
                  {p.value !== null ? ` (${p.value + 1})` : ''}
                </option>
              ))}
            </select>
          </Field>
          <NumberField label="Tempo" unit="BPM" min={30} max={300} value={opts.bpm} onChange={(bpm) => set({ bpm })} />
        </div>
        <div className="space-y-3 rounded-lg border border-line bg-obsidian/50 p-3.5">
          <Switch
            label="Add the sung intonation as pitch bend"
            hint="Vibrato, scoops and drift from the contour, within a ±2 semitone bend range. Notes stay on their semitones."
            checked={opts.pitchBend}
            onChange={(pitchBend) => set({ pitchBend })}
          />
          <Switch
            label={`Skip micro-notes under ${MICRO_NOTE_MS} ms`}
            hint={micro ? `${micro} note${micro === 1 ? '' : 's'} would be left out.` : 'There are none in this take.'}
            checked={opts.skipMicro}
            onChange={(skipMicro) => set({ skipMicro })}
          />
        </div>
      </div>
    ),
  };
}

// ── Project ──────────────────────────────────────────────────────────────────

function useProjectPane() {
  const audio = useStudio((s) => s.audio);
  const doc = useStudio((s) => s.doc);
  const pastLen = useStudio((s) => s.past.length);
  const dirty = useStudio(hasUnsavedWork);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const transpose = useStudio((s) => s.transpose);
  const size = useMemo(() => (audio && doc ? JSON.stringify(createProject(audio, doc, currentSettings()), null, 1).length : 0), [audio, doc, ceiling, transpose]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    label: 'Save project',
    file: audio ? projectFileName(audio.fileName) : 'take.contour.json',
    info: `${formatBytes(size)} · ${dirty ? 'unsaved changes' : 'no unsaved changes'} · ${MOD}+S saves without this dialog`,
    action: () => saveProject(),
    body: (
      <div className="space-y-4 text-[12.5px] leading-relaxed text-ink-2">
        <p>
          A small JSON file with your annotation work. Open it later with <span className="readout text-ink">{MOD}+O</span> or drop it on
          the window, together with the same audio file, to pick up where you left off.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-line bg-obsidian/50 p-3.5">
            <div className="eyebrow mb-2">Saved</div>
            <ul className="list-disc space-y-1 pl-4 marker:text-ink-3">
              <li>Every note, with your octave fixes, nudges, merges and deletions</li>
              <li>Detection settings (re-run on open)</li>
              <li>Vocal ceiling and transposition</li>
              <li>Label style, contour visibility, loop region</li>
            </ul>
          </div>
          <div className="rounded-lg border border-line bg-obsidian/50 p-3.5">
            <div className="eyebrow mb-2">Not saved</div>
            <ul className="list-disc space-y-1 pl-4 marker:text-ink-3">
              <li>The audio itself. Keep the file; the project recognises it by a fingerprint</li>
              <li>The pitch contour (rebuilt exactly from the audio)</li>
              <li>Undo history ({pastLen} step{pastLen === 1 ? '' : 's'} now)</li>
            </ul>
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => {
            closeModal();
            openFilePicker('project');
          }}
        >
          <ProjectIcon size={13} /> Open a project…
        </Button>
      </div>
    ),
  };
}

// ── Analysis data ────────────────────────────────────────────────────────────

function useDataPane() {
  const audio = useStudio((s) => s.audio);
  const result = useStudio((s) => s.result);
  const voiced = useMemo(() => (result ? result.track.midi.reduce((n, m) => (Number.isFinite(m) ? n + 1 : n), 0) : 0), [result]);
  return {
    label: 'Download data',
    file: audio ? `${fileStem(audio.fileName)}.pitch.json` : 'take.pitch.json',
    info: `${voiced.toLocaleString()} voiced frames · ~${formatBytes(voiced * 70 + 20_000)}`,
    action: () => exportData(),
    body: (
      <div className="space-y-3 text-[12.5px] leading-relaxed text-ink-2">
        <p>Everything the analysis knows, for scripts, notebooks and spreadsheets:</p>
        <ul className="list-disc space-y-1 pl-4 marker:text-ink-3">
          <li>Source file details and the detection settings</li>
          <li>Range diagnostics, ceiling and transposition</li>
          <li>Edited notes with times, MIDI numbers, cents and octave corrections</li>
          <li>Every voiced contour frame: time, Hz, MIDI (corrected) and confidence</li>
        </ul>
        <p className="text-ink-3">
          This is an export, not a project. It can&apos;t be opened again; use Project to save work you want to continue.
          {audio ? ` Take: ${audio.fileName}, ${formatDuration(audio.duration)}.` : ''}
        </p>
      </div>
    ),
  };
}
