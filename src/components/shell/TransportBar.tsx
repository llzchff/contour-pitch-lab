import { useMemo, useRef } from 'react';
import { player, PLAYBACK_RATES } from '../../audio/playback/engine';
import { setPlaybackRate, toggleLoop } from '../../services/transport';
import { usePlayhead } from '../../hooks/canvas';
import { channelLabel, formatClock, formatRate } from '../../lib/format';
import { loadDemo, openFilePicker } from '../../services/filePicker';
import { openExport } from '../../services/exporter';
import { toggleShortcuts } from '../../services/modal';
import { toggleLive } from '../../services/liveMic';
import { MOD } from '../../lib/shortcuts';
import { useStudio } from '../../state/store';
import { useDisplayModel } from '../../services/editing';
import { computeDiagnostics, TRANSPOSE_MAX, TRANSPOSE_MIN } from '../../editing/model';
import { PC_NAMES } from '../../dsp/key';
import { DownloadIcon, FolderIcon, KeyboardIcon, LogoMark, MicIcon, PanelRightIcon, SparkIcon, PauseIcon, PlayIcon, RepeatIcon, StopIcon, ToStartIcon } from '../ui/icons';
import { IconButton, Segmented } from '../ui/controls';

/** Transposition simulator: shifts labels, range stats and ceiling checks by −6…+6 semitones. */
function TransposeControl({ disabled }: { disabled: boolean }) {
  const t = useStudio((s) => s.transpose);
  const set = useStudio((s) => s.setTranspose);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const model = useDisplayModel();
  const above = useMemo(() => (model ? computeDiagnostics(model.notes, ceiling).aboveCount : 0), [model, ceiling]);
  const key = model?.key;
  const title = key
    ? `Transpose the take to test keys. Detected key here: ${key.label}. Double-click to reset.`
    : 'Transpose the take to test keys. Double-click to reset.';
  const btn = 'grid h-full w-7 place-items-center text-ink-2 hover:bg-raised hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div className={`flex h-8 items-center overflow-hidden rounded-md border ${t ? 'border-note/40' : 'border-line'} bg-obsidian`} title={title}>
      <button type="button" aria-label="Transpose down a semitone" className={btn} disabled={disabled || t <= TRANSPOSE_MIN} onClick={() => set(t - 1)}>
        −
      </button>
      <button
        type="button"
        className="flex h-full w-[92px] flex-col items-center justify-center leading-none disabled:opacity-40"
        disabled={disabled}
        onDoubleClick={() => set(0)}
        aria-label={`Transpose ${t} semitones`}
      >
        <span className="text-[9px] uppercase tracking-wider text-ink-3">Transpose</span>
        <span className={`readout mt-[3px] text-[12px] font-semibold ${t ? 'text-note' : 'text-ink'}`}>
          {t > 0 ? '+' : t < 0 ? '−' : '±'}
          {Math.abs(t)} st
          {key && <span className="font-normal text-ink-3"> · {PC_NAMES[key.tonic]}{key.mode === 'minor' ? 'm' : ''}</span>}
        </span>
      </button>
      <button type="button" aria-label="Transpose up a semitone" className={btn} disabled={disabled || t >= TRANSPOSE_MAX} onClick={() => set(t + 1)}>
        +
      </button>
      {model && (
        <span
          className={`readout mr-1 rounded px-1.5 py-px text-[10.5px] ${above ? 'bg-alert/15 text-alert' : 'text-ink-3'}`}
          title="Notes above your vocal ceiling at this transposition"
        >
          ▲{above}
        </span>
      )}
    </div>
  );
}

function SpeedControl({ disabled }: { disabled: boolean }) {
  const rate = useStudio((s) => s.playbackRate);
  const pitchPreserved = useStudio((s) => s.pitchPreserved);
  return (
    <div
      className="w-[212px]"
      title={pitchPreserved ? 'Playback speed (pitch preserved)' : 'Playback speed: this browser could not preserve pitch for this file'}
    >
      <Segmented
        ariaLabel="Playback speed"
        value={rate}
        disabled={disabled}
        onChange={setPlaybackRate}
        options={PLAYBACK_RATES.map((r) => ({ value: r, label: `${r}×` }))}
      />
    </div>
  );
}

function TimeReadout() {
  const ref = useRef<HTMLSpanElement>(null);
  usePlayhead((t) => {
    if (ref.current) ref.current.textContent = formatClock(t);
  });
  return (
    <span ref={ref} className="readout text-[15px] font-medium text-ink">
      00:00.000
    </span>
  );
}

function StatusPill() {
  const status = useStudio((s) => s.status);
  const progress = useStudio((s) => s.progress);
  const noteCount = useStudio((s) => s.doc?.notes.length ?? 0);

  let dot = 'bg-ink-3';
  let pulse = false;
  let label = 'No audio';
  if (status === 'loading' || status === 'analyzing') {
    dot = 'bg-contour';
    pulse = true;
    const pct = Math.round((progress?.value ?? 0) * 100);
    label = `${status === 'loading' ? 'Loading' : 'Analyzing'} ${pct}%`;
  } else if (status === 'ready') {
    dot = 'bg-contour';
    label = `${noteCount} notes`;
  } else if (status === 'error') {
    dot = 'bg-alert';
    label = 'Error';
  }

  return (
    <div className="flex h-7 items-center gap-2 rounded-full border border-line bg-panel px-3" role="status" aria-live="polite">
      <span className={`h-1.5 w-1.5 rounded-full ${dot} ${pulse ? 'animate-pulse-dot' : ''}`} />
      <span className="readout text-[11.5px] text-ink-2">{label}</span>
    </div>
  );
}

export function TransportBar() {
  const audio = useStudio((s) => s.audio);
  const isPlaying = useStudio((s) => s.isPlaying);
  const inspectorOpen = useStudio((s) => s.inspectorOpen);
  const toggleInspector = useStudio((s) => s.toggleInspector);
  const loopEnabled = useStudio((s) => s.loopEnabled);
  const hasResult = useStudio((s) => !!s.doc);
  const view = useStudio((s) => s.view);
  const hasAudio = !!audio;

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2.5 pr-1">
        <LogoMark />
        <div className="leading-none">
          <div className="text-[13.5px] font-semibold tracking-tight text-ink">Contour</div>
          <div className="mt-0.5 text-[10px] tracking-wide text-ink-3">Vocal Pitch Lab</div>
        </div>
      </div>

      <div className="h-6 w-px bg-line" />

      <div className="flex items-center gap-0.5" role="group" aria-label="Transport">
        <IconButton label="Return to start (Home)" disabled={!hasAudio} onClick={() => player.seek(0)}>
          <ToStartIcon />
        </IconButton>
        <IconButton
          label={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          disabled={!hasAudio}
          active={isPlaying}
          onClick={() => player.toggle()}
          className={isPlaying ? '!text-contour' : ''}
        >
          {isPlaying ? <PauseIcon /> : <PlayIcon />}
        </IconButton>
        <IconButton label="Stop" disabled={!hasAudio} onClick={() => player.stop()}>
          <StopIcon />
        </IconButton>
      </div>

      <div className="flex h-8 items-baseline gap-1.5 rounded-md border border-line bg-obsidian px-3 pt-[5px]">
        <TimeReadout />
        <span className="readout text-[12px] text-ink-3">/ {formatClock(audio?.duration ?? 0)}</span>
      </div>

      <IconButton
        label={loopEnabled ? 'Loop on (L)' : 'Loop off (L)'}
        disabled={!hasAudio}
        active={loopEnabled}
        onClick={toggleLoop}
        className={loopEnabled ? '!text-contour' : ''}
      >
        <RepeatIcon />
      </IconButton>
      <SpeedControl disabled={!hasAudio} />
      <TransposeControl disabled={!hasResult} />

      <div className="min-w-0 flex-1 px-2">
        {audio && (
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-[13px] font-medium text-ink" title={audio.fileName}>
              {audio.fileName}
            </span>
            <span className="readout hidden shrink-0 text-[11.5px] text-ink-3 2xl:inline">
              {formatRate(audio.sourceSampleRate)} · {channelLabel(audio.sourceChannels)}
            </span>
          </div>
        )}
      </div>

      <StatusPill />

      <IconButton label="Live pitch from your microphone (V)" active={view === 'live'} aria-pressed={view === 'live'} onClick={toggleLive}>
        <MicIcon />
      </IconButton>
      <IconButton label="Load demo vocal phrase (synthesised in the browser)" onClick={() => void loadDemo()}>
        <SparkIcon />
      </IconButton>
      <IconButton label="Open audio or project (O)" onClick={() => openFilePicker()}>
        <FolderIcon />
      </IconButton>
      <IconButton label={`Export PNG, MIDI, project… (${MOD}+E)`} disabled={!hasResult} onClick={() => openExport()}>
        <DownloadIcon />
      </IconButton>
      <IconButton label="Keyboard shortcuts (?)" onClick={toggleShortcuts}>
        <KeyboardIcon />
      </IconButton>
      <IconButton label="Toggle inspector (I)" active={inspectorOpen} onClick={toggleInspector}>
        <PanelRightIcon />
      </IconButton>
    </header>
  );
}
