import { useMemo, useState } from 'react';
import { SHORTCUT_GROUPS, type ShortcutItem } from '../../lib/shortcuts';
import { Modal } from './Modal';

function Chord({ keys }: { keys: string[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {keys.map((k, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-[10px] text-ink-3">+</span>}
          <kbd className="readout inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[5px] border border-line-strong border-b-[2px] bg-raised px-1.5 text-[11px] text-ink">
            {k}
          </kbd>
        </span>
      ))}
    </span>
  );
}

function Row({ item }: { item: ShortcutItem }) {
  return (
    <div className="flex items-center justify-between gap-3 py-[5px]">
      <span className="min-w-0 text-[12.5px] text-ink-2">{item.label}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        {item.keys.map((chord, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            {i > 0 && <span className="text-[10.5px] text-ink-3">or</span>}
            <Chord keys={chord} />
          </span>
        ))}
      </span>
    </div>
  );
}

/** `?` overlay: every keyboard and mouse shortcut, filterable. */
export function ShortcutsDialog() {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((it) => `${g.title} ${it.label} ${it.keys.flat().join(' ')}`.toLowerCase().includes(needle)),
    })).filter((g) => g.items.length);
  }, [q]);

  return (
    <Modal title="Keyboard shortcuts" subtitle="Press ? any time to open this list" width={860}>
      <div className="border-b border-line px-5 py-3">
        <input
          data-autofocus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter: loop, octave, export…"
          aria-label="Filter shortcuts"
          className="h-8 w-full rounded-md border border-line bg-obsidian px-3 text-[12.5px] text-ink placeholder:text-ink-3 focus:border-contour/60 focus:outline-none"
        />
      </div>
      <div className="gap-x-8 px-5 py-4 md:columns-2">
        {groups.map((g) => (
          <section key={g.title} className="mb-5 break-inside-avoid">
            <h3 className="eyebrow mb-1.5">{g.title}</h3>
            <div className="divide-y divide-line/60">
              {g.items.map((it) => (
                <Row key={it.label} item={it} />
              ))}
            </div>
          </section>
        ))}
        {!groups.length && <p className="text-[12.5px] text-ink-3">No shortcut matches “{q}”.</p>}
      </div>
    </Modal>
  );
}
