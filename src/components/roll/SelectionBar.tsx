import type { EditKind } from '../../editing/document';
import { canMerge, clearSelection, edit } from '../../services/editing';
import { useStudio } from '../../state/store';
import { CloseIcon, MergeIcon, TrashIcon } from '../ui/icons';

function Action({
  label,
  hint,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (${hint})`}
      disabled={disabled}
      onClick={onClick}
      className={`readout flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-[11.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        danger ? 'text-alert hover:bg-alert/15' : 'text-ink-2 hover:bg-raised hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Floating correction toolbar shown while notes are selected:
 * octave ±12 (tracker octave errors), nudge ±1, merge, delete.
 */
export function SelectionBar() {
  const count = useStudio((s) => s.selection.length);
  const mergeable = useStudio(canMerge);
  if (!count) return null;
  const run = (k: EditKind) => () => edit(k);

  return (
    <div
      className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-line-strong bg-raised/95 p-1 shadow-[0_8px_30px_-8px_rgb(0_0_0/0.7)] backdrop-blur"
      role="toolbar"
      aria-label="Edit selected notes"
      data-roll-ui
    >
      <span className="readout px-2 text-[11.5px] text-note">{count} selected</span>
      <div className="mx-0.5 h-4 w-px bg-line" />
      <Action label="Octave down" hint="Shift+↓" onClick={run('octaveDown')}>
        −12
      </Action>
      <Action label="Semitone down" hint="↓" onClick={run('down')}>
        −1
      </Action>
      <Action label="Semitone up" hint="↑" onClick={run('up')}>
        +1
      </Action>
      <Action label="Octave up" hint="Shift+↑" onClick={run('octaveUp')}>
        +12
      </Action>
      <div className="mx-0.5 h-4 w-px bg-line" />
      <Action label="Merge adjacent notes" hint="M" onClick={run('merge')} disabled={!mergeable}>
        <MergeIcon size={13} /> Merge
      </Action>
      <Action label="Delete notes" hint="Delete" onClick={run('delete')} danger>
        <TrashIcon size={13} />
      </Action>
      <div className="mx-0.5 h-4 w-px bg-line" />
      <Action label="Clear selection" hint="Esc" onClick={clearSelection}>
        <CloseIcon size={11} />
      </Action>
    </div>
  );
}
