import { useState } from 'react';
import { formatDuration } from '../../lib/format';
import { loadDemo, openFilePicker } from '../../services/filePicker';
import { useStudio } from '../../state/store';
import { Button, Kbd } from '../ui/controls';
import { CloseIcon, LockIcon, MicIcon, ProjectIcon, SparkIcon } from '../ui/icons';
import { enterLive } from '../../services/liveMic';

/** Shown when a project was opened before its audio. */
function PendingProject() {
  const p = useStudio((s) => s.pendingProject);
  if (!p) return null;
  return (
    <div className="mt-5 flex w-full items-start gap-2.5 rounded-lg border border-contour/30 bg-contour/[0.06] px-3.5 py-2.5 text-left">
      <ProjectIcon size={15} className="mt-0.5 shrink-0 text-contour" />
      <div className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">
        <span className="text-ink">Project ready:</span> {p.annotations.notes.length} notes for{' '}
        <span className="readout text-ink">“{p.source.fileName}”</span> ({formatDuration(p.source.duration)}). Open or drop that audio file to
        restore it.
      </div>
      <button
        type="button"
        aria-label="Discard pending project"
        title="Discard"
        onClick={() => useStudio.setState({ pendingProject: null })}
        className="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-3 hover:bg-raised hover:text-ink"
      >
        <CloseIcon size={11} />
      </button>
    </div>
  );
}

const FORMATS = ['WAV', 'MP3', 'FLAC', 'M4A', 'Project .contour.json'];

/** Stylised contour + note blocks used as the dropzone illustration. */
function Illustration({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 220 70" className="h-[70px] w-[220px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1="0" x2="220" y1={8 + i * 13} y2={8 + i * 13} stroke="#23293A" strokeWidth="1" />
      ))}
      <rect x="14" y="42" width="44" height="8" rx="2.5" fill="#F59E0B" opacity={active ? 1 : 0.85} />
      <rect x="64" y="29" width="38" height="8" rx="2.5" fill="#F59E0B" opacity={active ? 1 : 0.85} />
      <rect x="108" y="16" width="56" height="8" rx="2.5" fill="#F43F5E" opacity={active ? 1 : 0.85} />
      <rect x="170" y="29" width="36" height="8" rx="2.5" fill="#F59E0B" opacity={active ? 1 : 0.85} />
      <path
        d="M10 50c8-3 12-5 22-4s18 1 26-1c6-2 4-12 12-13s14 1 24-1c6-2 4-12 12-13 10-1 8 4 14 1s8-4 14-1 8 3 14-1c6-3 2 12 10 12s14 1 20-1"
        fill="none"
        stroke="#38BDF8"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Dropzone() {
  const [over, setOver] = useState(false);

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false) /* the window-level DropOverlay handles the file */}
        className={`w-full max-w-[560px] rounded-xl border border-dashed p-1 transition-all duration-150 ${
          over ? 'border-contour bg-contour/[0.06] shadow-[0_0_0_4px_rgb(56_189_248/0.10)]' : 'border-line-strong bg-panel/70'
        }`}
      >
        <div className="flex flex-col items-center px-8 pb-7 pt-9 text-center">
          <Illustration active={over} />
          <h1 className="mt-6 text-[19px] font-semibold tracking-tight text-ink">{over ? 'Release to analyze' : 'Drop a vocal take'}</h1>
          <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-ink-2">
            Pitch is tracked with YIN in a background worker, then segmented into semitone notes.
          </p>

          <div className="mt-6 flex items-center gap-2.5">
            <Button variant="primary" onClick={() => openFilePicker()}>
              Choose file
            </Button>
            <Button variant="ghost" onClick={() => void loadDemo()}>
              <SparkIcon size={14} /> Load demo vocal phrase
            </Button>
            <Button variant="ghost" onClick={enterLive}>
              <MicIcon size={14} /> Sing live
            </Button>
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-ink-3">
            or press <Kbd>O</Kbd> · <Kbd>?</Kbd> for all shortcuts
          </div>
          <PendingProject />

          <div className="mt-6 flex gap-1.5">
            {FORMATS.map((f) => (
              <span key={f} className="readout rounded border border-line bg-obsidian px-2 py-0.5 text-[10.5px] text-ink-3">
                {f}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-center gap-2 rounded-b-[10px] border-t border-line bg-obsidian/60 px-4 py-2.5 text-[11.5px] text-ink-3">
          <LockIcon size={13} className="text-contour" />
          Decoded and analyzed in this tab. Nothing is uploaded.
        </div>
      </div>
    </div>
  );
}
