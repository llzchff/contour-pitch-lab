import { useEffect, useState } from 'react';
import { formatBytes } from '../../lib/format';
import { cancelAnalysis } from '../../services/session';
import { useStudio } from '../../state/store';
import type { AnalysisStage } from '../../types/audio';
import { Button, Kbd } from '../ui/controls';
import { CheckIcon } from '../ui/icons';

const STEPS: { stage: AnalysisStage; label: string }[] = [
  { stage: 'decoding', label: 'Decode' },
  { stage: 'resampling', label: 'Resample' },
  { stage: 'filtering', label: 'Bandpass' },
  { stage: 'tracking', label: 'YIN F0' },
  { stage: 'segmenting', label: 'Notes' },
];

function useElapsed(startedAt: number | undefined) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, []);
  return startedAt ? (now - startedAt) / 1000 : 0;
}

export function AnalysisProgress() {
  const progress = useStudio((s) => s.progress);
  const audio = useStudio((s) => s.audio);
  const status = useStudio((s) => s.status);
  const isReanalysis = useStudio((s) => !!s.result);
  const elapsed = useElapsed(progress?.startedAt);

  const value = progress?.value ?? 0;
  const pct = Math.round(value * 100);
  const steps = isReanalysis ? STEPS.slice(2) : STEPS;
  const activeIdx = Math.max(0, steps.findIndex((s) => s.stage === progress?.stage));

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-[520px] rounded-xl border border-line bg-panel p-6 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.6)]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="eyebrow">{status === 'loading' ? 'Preparing audio' : isReanalysis ? 'Re-analyzing' : 'Analyzing pitch'}</div>
            <div className="mt-1 truncate text-[15px] font-medium text-ink">{audio?.fileName ?? 'Decoding file…'}</div>
            {audio && (
              <div className="readout mt-0.5 text-[11.5px] text-ink-3">
                {formatBytes(audio.fileSizeBytes)} · {audio.duration.toFixed(1)} s
              </div>
            )}
          </div>
          <div className="readout text-right">
            <div className="text-[28px] font-semibold leading-none text-ink">
              {pct}
              <span className="text-[15px] text-ink-3">%</span>
            </div>
            <div className="mt-1.5 text-[11px] text-ink-3">{elapsed.toFixed(1)} s</div>
          </div>
        </div>

        <div
          className="relative mt-5 h-1.5 overflow-hidden rounded-full bg-obsidian ring-1 ring-line"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Analysis progress"
        >
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[linear-gradient(90deg,#0ea5e9,#38bdf8_60%,#7dd3fc)] transition-[width] duration-150 ease-out"
            style={{ width: `${Math.max(2, pct)}%` }}
          />
          <div className="animate-shimmer absolute inset-0 bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.14),transparent)] bg-[length:50%_100%] bg-no-repeat" />
        </div>

        <ol className="mt-5 grid gap-1" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
          {steps.map((s, i) => {
            const done = i < activeIdx;
            const active = i === activeIdx;
            return (
              <li key={s.stage} className="flex flex-col items-center gap-1.5">
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ring-1 ${
                    done ? 'bg-contour/15 text-contour ring-contour/40' : active ? 'ring-contour' : 'text-ink-3 ring-line'
                  }`}
                >
                  {done ? <CheckIcon size={11} /> : active ? <span className="animate-pulse-dot h-1.5 w-1.5 rounded-full bg-contour" /> : null}
                </span>
                <span className={`text-[11px] ${active ? 'text-ink' : done ? 'text-ink-2' : 'text-ink-3'}`}>{s.label}</span>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
            Runs in a Web Worker. The UI stays responsive.
          </span>
          <Button variant="ghost" size="sm" onClick={cancelAnalysis}>
            Cancel <Kbd>Esc</Kbd>
          </Button>
        </div>
      </div>
    </div>
  );
}
