import { useMemo } from 'react';
import { player } from '../../audio/playback/engine';
import { formatCents, midiToHz, midiToNoteName } from '../../dsp/pitch';
import { openExport } from '../../services/exporter';
import { formatClock, formatDuration } from '../../lib/format';
import { timePerNote } from '../../lib/stats';
import { computeDiagnostics } from '../../editing/model';
import { useDisplayModel } from '../../services/editing';
import { closeSessionGuarded } from '../../services/filePicker';
import { useStudio } from '../../state/store';
import type { NoteBlock } from '../../types/audio';
import { Button } from '../ui/controls';
import { AlertIcon, CloseIcon, DownloadIcon } from '../ui/icons';
import { PitchOverview } from './PitchOverview';

function StatTile({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: 'default' | 'alert' | 'note' | 'contour';
}) {
  const valueColor = { default: 'text-ink', alert: 'text-alert', note: 'text-note', contour: 'text-contour' }[tone];
  return (
    <div
      className={`rounded-lg border bg-panel px-3.5 py-3 ${tone === 'alert' ? 'border-alert/35 bg-[linear-gradient(180deg,rgb(244_63_94/0.07),transparent)]' : 'border-line'}`}
    >
      <div className="eyebrow flex items-center gap-1.5">
        {tone === 'alert' && <AlertIcon size={11} className="text-alert" />}
        {label}
      </div>
      <div className={`readout mt-1.5 truncate text-[20px] font-semibold leading-tight ${valueColor}`}>{value}</div>
      {sub && <div className="readout mt-0.5 truncate text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

function Card({ title, aside, children, className = '' }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-panel ${className}`}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h3 className="text-[12.5px] font-medium text-ink-2">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

function Legend({ ceiling }: { ceiling: number }) {
  const item = (swatch: React.ReactNode, label: string) => (
    <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
      {swatch}
      {label}
    </span>
  );
  return (
    <div className="flex items-center gap-4">
      {item(<span className="h-[2px] w-4 rounded bg-contour" />, 'Contour')}
      {item(<span className="h-2 w-3.5 rounded-[2px] bg-note" />, 'Notes')}
      {item(<span className="h-0 w-4 border-t border-dashed border-alert" />, `Ceiling ${midiToNoteName(ceiling)}`)}
    </div>
  );
}

function NoteHistogram({ notes, ceiling, lo, hi }: { notes: NoteBlock[]; ceiling: number; lo: number; hi: number }) {
  const per = useMemo(() => timePerNote(notes), [notes]);
  const keys = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const max = Math.max(...keys.map((k) => per.get(k) ?? 0), 0.001);
  return (
    <div className="px-4 pb-3 pt-4">
      <div className="flex h-40 items-end gap-[3px]">
        {keys.map((k) => {
          const sec = per.get(k) ?? 0;
          const above = k > ceiling;
          return (
            <div key={k} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" title={`${midiToNoteName(k)} · ${sec.toFixed(2)} s`}>
              <div
                className={`w-full rounded-t-[2px] transition-opacity group-hover:opacity-100 ${above ? 'bg-alert/85' : 'bg-note/80'} ${sec ? '' : 'opacity-0'}`}
                style={{ height: `${Math.max(sec ? 2 : 0, (sec / max) * 100)}%` }}
              />
              {k === ceiling && <div className="absolute -right-[2px] bottom-0 top-0 border-r border-dashed border-alert/70" />}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {keys.map((k) => (
          <div key={k} className="readout min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[9.5px] text-ink-3">
            {k === lo || k === hi || k % 12 === 0 ? midiToNoteName(k) : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

function CentsBar({ cents }: { cents: number }) {
  const pos = Math.max(-50, Math.min(50, cents));
  return (
    <div className="relative h-1.5 w-14 rounded-full bg-obsidian ring-1 ring-line" aria-hidden="true">
      <div className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
      <div
        className={`absolute top-1/2 h-2.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full ${Math.abs(cents) > 25 ? 'bg-note' : 'bg-contour'}`}
        style={{ left: `${50 + pos}%` }}
      />
    </div>
  );
}

const MAX_ROWS = 1500;

function NoteTable({ notes, ceiling }: { notes: NoteBlock[]; ceiling: number }) {
  const rows = notes.slice(0, MAX_ROWS);
  return (
    <div className="max-h-[248px] overflow-y-auto">
      <table className="w-full text-left text-[12px]">
        <thead className="sticky top-0 z-[1] bg-panel text-ink-3">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
            <th className="w-10 !pl-4">#</th>
            <th>Note</th>
            <th>Start</th>
            <th>Length</th>
            <th>Offset</th>
            <th className="!pr-4 text-right">Conf</th>
          </tr>
        </thead>
        <tbody className="readout">
          {rows.map((n, i) => {
            const above = n.midiNote > ceiling;
            return (
              <tr
                key={n.id}
                onClick={() => player.seek(n.startTime)}
                className="cursor-pointer border-t border-line/70 text-ink-2 hover:bg-raised [&>td]:px-3 [&>td]:py-1.5"
              >
                <td className="!pl-4 text-ink-3">{i + 1}</td>
                <td className={`font-semibold ${above ? 'text-alert' : 'text-note'}`}>{n.noteName}</td>
                <td>{formatClock(n.startTime)}</td>
                <td>{((n.endTime - n.startTime) * 1000).toFixed(0)} ms</td>
                <td>
                  <span className="flex items-center gap-2">
                    <CentsBar cents={n.avgCentsOffset} />
                    <span className="w-11 text-right">{formatCents(n.avgCentsOffset)}</span>
                  </span>
                </td>
                <td className="!pr-4 text-right">{n.meanConfidence.toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {notes.length > MAX_ROWS && (
        <p className="border-t border-line px-4 py-2 text-[11.5px] text-ink-3">
          Showing the first {MAX_ROWS} of {notes.length} notes. Export the analysis data for the full list.
        </p>
      )}
      {notes.length === 0 && <p className="px-4 py-6 text-center text-[12.5px] text-ink-3">No notes detected. Try a lower confidence threshold or a wider band.</p>}
    </div>
  );
}

export function SummaryView() {
  const audio = useStudio((s) => s.audio)!;
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const transpose = useStudio((s) => s.transpose);
  const model = useDisplayModel()!;
  const notes = model.notes;
  const d = useMemo(() => computeDiagnostics(notes, ceiling), [notes, ceiling]);
  const result = model.doc.result;
  const name = (m: number | null) => (m === null ? '—' : midiToNoteName(m));
  const avgLen = d.validCount ? d.sungSeconds / d.validCount : 0;
  const histLo = Math.min(d.lowest ?? 60, ceiling) - 1;
  const histHi = Math.max(d.highest ?? 72, ceiling) + 1;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1440px] space-y-4 p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="eyebrow">Analysis{transpose ? ` · transposed ${transpose > 0 ? '+' : '−'}${Math.abs(transpose)} st` : ''}</div>
            <h1 className="mt-1 truncate text-[20px] font-semibold tracking-tight text-ink">{audio.fileName}</h1>
            <p className="readout mt-0.5 text-[11.5px] text-ink-3">
              {formatDuration(audio.duration)} · {result.track.length.toLocaleString()} frames · {(result.track.hopSeconds * 1000).toFixed(1)} ms hop ·
              analyzed in {(result.summary.processingMs / 1000).toFixed(2)} s
              {model.key ? ` · key ${model.key.label}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => openExport()}>
              <DownloadIcon size={13} /> Export…
            </Button>
            <Button variant="subtle" size="sm" onClick={closeSessionGuarded}>
              <CloseIcon size={12} /> Close
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(148px,1fr))] gap-2.5">
          <StatTile
            label="Notes"
            value={d.validCount}
            sub={d.validCount ? `avg ${(avgLen * 1000).toFixed(0)} ms · ${d.microCount} micro ignored` : 'none detected'}
            tone="note"
          />
          <StatTile label="Range" value={d.lowest === null ? '—' : `${name(d.lowest)}–${name(d.highest)}`} sub={d.span !== null ? `${d.span} semitones` : undefined} />
          <StatTile
            label="Tessitura"
            value={d.tessituraLo === null ? '—' : `${name(d.tessituraLo)}–${name(d.tessituraHi)}`}
            sub="middle 80% of sung time"
          />
          <StatTile
            label="Median pitch"
            value={d.median === null ? '—' : name(Math.round(d.median))}
            sub={d.median !== null ? `${midiToHz(d.median).toFixed(1)} Hz` : undefined}
            tone="contour"
          />
          <StatTile label="Intonation" value={d.meanAbsCents === null ? '—' : `${d.meanAbsCents.toFixed(1)}¢`} sub="mean |offset|" />
          <StatTile label="Sung time" value={formatClock(d.sungSeconds, false)} sub={`of ${formatClock(audio.duration, false)} total`} />
          <StatTile
            label={`Above ${midiToNoteName(ceiling)}`}
            value={d.aboveCount ? d.aboveCount : 'Clear'}
            sub={d.aboveCount ? `${d.aboveSeconds.toFixed(1)} s · peak ${name(d.peakAbove)}` : 'no ceiling alerts'}
            tone={d.aboveCount ? 'alert' : 'default'}
          />
        </div>

        <Card title="Pitch overview" aside={<Legend ceiling={ceiling} />}>
          <div className="px-2 pb-1 pt-2">
            <PitchOverview notes={notes} midi={model.midi} track={model.track} duration={audio.duration} ceiling={ceiling} />
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
          <Card title="Time on each note" aside={<span className="readout text-[11px] text-ink-3">seconds per semitone</span>}>
            <NoteHistogram notes={notes} ceiling={ceiling} lo={histLo} hi={histHi} />
          </Card>
          <Card title="Note list" aside={<span className="readout text-[11px] text-ink-3">click a row to seek</span>}>
            <NoteTable notes={notes} ceiling={ceiling} />
          </Card>
        </div>
      </div>
    </div>
  );
}
