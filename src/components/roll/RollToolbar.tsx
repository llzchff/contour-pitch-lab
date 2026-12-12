import { PC_NAMES } from '../../dsp/key';
import { formatRulerTime } from '../../roll/geometry';
import type { LabelMode } from '../../roll/renderer';
import { viewport } from '../../roll/viewport';
import { clearLoop } from '../../services/transport';
import { redo, undo, useDisplayModel } from '../../services/editing';
import { useStudio } from '../../state/store';
import { Segmented } from '../ui/controls';
import { CloseIcon, FitIcon, FollowIcon, MinusIcon, PitchLineIcon, PlusIcon, RedoIcon, RepeatIcon, UndoIcon, WaveIcon } from '../ui/icons';
import { rollHandle } from './PianoRoll';

function ToggleChip({
  on,
  onClick,
  label,
  title,
  children,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors ${
        on ? 'border-contour/40 bg-contour/10 text-contour' : 'border-line text-ink-3 hover:border-line-strong hover:text-ink-2'
      }`}
    >
      {children}
      {label}
    </button>
  );
}

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

/** Undo / redo for note edits and re-analyses. */
export function HistoryButtons() {
  const undoLabel = useStudio((s) => (s.past.length && s.doc ? s.doc.label : null));
  const redoLabel = useStudio((s) => (s.future.length ? s.future[0].label : null));
  const cls =
    'grid h-7 w-7 place-items-center rounded-md text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className={cls}
        onClick={undo}
        disabled={!undoLabel}
        aria-label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
        title={undoLabel ? `Undo ${undoLabel} (${MOD}Z)` : `Nothing to undo (${MOD}Z)`}
      >
        <UndoIcon size={14} />
      </button>
      <button
        type="button"
        className={cls}
        onClick={redo}
        disabled={!redoLabel}
        aria-label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
        title={redoLabel ? `Redo ${redoLabel} (${MOD}Shift+Z)` : `Nothing to redo (${MOD}Shift+Z)`}
      >
        <RedoIcon size={14} />
      </button>
    </div>
  );
}

function Divider() {
  return <div className="mx-1 h-5 w-px bg-line" />;
}

export function ViewTabs() {
  const view = useStudio((s) => s.view);
  const setView = useStudio((s) => s.setView);
  return (
    <div className="w-[262px]">
      <Segmented
        ariaLabel="View"
        value={view}
        onChange={setView}
        options={[
          { value: 'roll', label: 'Piano roll' },
          { value: 'summary', label: 'Summary' },
          { value: 'live', label: 'Live mic', title: 'Real-time pitch from your microphone (V)' },
        ]}
      />
    </div>
  );
}

export function RollToolbar() {
  const model = useDisplayModel();
  const labelMode = useStudio((s) => s.labelMode);
  const setLabelMode = useStudio((s) => s.setLabelMode);
  const solfegeDo = useStudio((s) => s.solfegeDo);
  const setSolfegeDo = useStudio((s) => s.setSolfegeDo);
  const follow = useStudio((s) => s.followPlayhead);
  const setFollow = useStudio((s) => s.setFollow);
  const showContour = useStudio((s) => s.showContour);
  const toggleContour = useStudio((s) => s.toggleContour);
  const showPitchLine = useStudio((s) => s.showPitchLine);
  const togglePitchLine = useStudio((s) => s.togglePitchLine);
  const loop = useStudio((s) => s.loop);
  const loopEnabled = useStudio((s) => s.loopEnabled);
  const key = model?.key ?? null;

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
      <ViewTabs />
      <Divider />
      <HistoryButtons />
      <Divider />

      <span className="text-[11.5px] text-ink-3">Labels</span>
      <div className="w-[196px]">
        <Segmented<LabelMode>
          ariaLabel="Note labels"
          value={labelMode}
          onChange={setLabelMode}
          options={[
            { value: 'note', label: 'Note' },
            { value: 'solfege', label: 'Solfège' },
            { value: 'midi', label: 'MIDI' },
          ]}
        />
      </div>
      {labelMode === 'solfege' && (
        <label className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
          Do =
          <select
            value={String(solfegeDo)}
            onChange={(e) => setSolfegeDo(e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
            className="readout h-7 rounded-md border border-line bg-obsidian px-1.5 text-[12px] text-ink outline-none focus:border-contour/60"
          >
            <option value="auto">Auto{key ? ` · ${PC_NAMES[key.doPc]} (${key.label})` : ''}</option>
            {PC_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}

      <Divider />
      <ToggleChip on={showContour} onClick={toggleContour} label="Contour" title="Show the continuous pitch curve">
        <WaveIcon size={13} />
      </ToggleChip>
      <ToggleChip on={showPitchLine} onClick={togglePitchLine} label="Pitch line" title="A line across the roll at the sung pitch under the playhead, with its note, cents and Hz (P)">
        <PitchLineIcon size={13} />
      </ToggleChip>
      <ToggleChip on={follow} onClick={() => setFollow(!follow)} label="Follow" title="Auto-scroll with the playhead">
        <FollowIcon size={13} />
      </ToggleChip>

      <div className="flex-1" />

      {loop && (
        <div
          className={`flex h-7 items-center gap-1.5 rounded-md border pl-2 pr-1 ${
            loopEnabled ? 'border-contour/35 bg-contour/[0.07] text-contour' : 'border-line text-ink-3'
          }`}
          title="Loop region (drag on the ruler to change, [ and ] set it at the playhead)"
        >
          <RepeatIcon size={13} />
          <span className="readout text-[11.5px]">
            {formatRulerTime(loop.start, 0.01)} → {formatRulerTime(loop.end, 0.01)}
            <span className="text-ink-3"> · {(loop.end - loop.start).toFixed(2)} s</span>
          </span>
          <button
            type="button"
            aria-label="Clear loop"
            onClick={clearLoop}
            className="grid h-5 w-5 place-items-center rounded text-ink-3 hover:bg-raised hover:text-ink"
          >
            <CloseIcon size={10} />
          </button>
        </div>
      )}

      <div className="flex items-center rounded-md border border-line">
        <button
          type="button"
          aria-label="Zoom out (−)"
          title="Zoom out (−)"
          onClick={() => viewport.zoomTime(1 / 1.6)}
          className="grid h-7 w-7 place-items-center text-ink-2 hover:bg-raised hover:text-ink"
        >
          <MinusIcon size={13} />
        </button>
        <div className="h-4 w-px bg-line" />
        <button
          type="button"
          aria-label="Zoom in (+)"
          title="Zoom in (+)"
          onClick={() => viewport.zoomTime(1.6)}
          className="grid h-7 w-7 place-items-center text-ink-2 hover:bg-raised hover:text-ink"
        >
          <PlusIcon size={13} />
        </button>
      </div>
      <button
        type="button"
        onClick={() => rollHandle.renderer?.fitPitch()}
        title="Fit the vertical range to the sung notes (F)"
        className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] text-ink-2 hover:border-line-strong hover:text-ink"
      >
        <FitIcon size={13} /> Auto-fit range
      </button>
    </div>
  );
}
