import { useMemo, useState } from 'react';
import { fileExtension } from '../../audio/decoder';
import { bestTransposeForCeiling, computeDiagnostics, MICRO_NOTE_MS } from '../../editing/model';
import { formatCents, midiToHz, midiToNoteName } from '../../dsp/pitch';
import { channelLabel, formatBytes, formatClock, formatHz, formatRate } from '../../lib/format';
import { VOICE_PRESETS } from '../../lib/stats';
import { editsOnCurrentAnalysis, useDisplayModel } from '../../services/editing';
import { resetParamsLive, updateParams } from '../../services/live';
import { paramsDirty, useStudio } from '../../state/store';
import { Button, KeyValue, LogRangeSlider, NumberField, Section, Segmented, SliderField } from '../ui/controls';
import { AlertIcon, ChevronIcon, ResetIcon } from '../ui/icons';
import { LiveInputSection } from '../live/LiveInputSection';

const name = (m: number | null) => (m === null ? '—' : midiToNoteName(m));
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`;

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'note' | 'contour' }) {
  return (
    <div className="rounded-md border border-line bg-obsidian/60 px-2.5 py-2">
      <div className="text-[10.5px] text-ink-3">{label}</div>
      <div className={`readout mt-0.5 truncate text-[14px] font-semibold ${tone === 'note' ? 'text-note' : tone === 'contour' ? 'text-contour' : 'text-ink'}`}>
        {value}
      </div>
      {sub && <div className="readout truncate text-[10.5px] text-ink-3">{sub}</div>}
    </div>
  );
}

function DiagnosticsSection() {
  const model = useDisplayModel();
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const transpose = useStudio((s) => s.transpose);
  const d = useMemo(() => (model ? computeDiagnostics(model.notes, ceiling) : null), [model, ceiling]);

  return (
    <Section
      title="Range diagnostics"
      aside={
        transpose ? (
          <span className="readout rounded bg-note/15 px-1.5 py-px text-[10.5px] text-note">{signed(transpose)} st</span>
        ) : null
      }
    >
      {!d ? (
        <p className="text-[12.5px] text-ink-3">Analyze a take to see its range.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <Stat label="Lowest" value={name(d.lowest)} sub={d.lowest !== null ? formatHz(midiToHz(d.lowest)) : undefined} />
            <Stat label="Highest" value={name(d.highest)} sub={d.highest !== null ? formatHz(midiToHz(d.highest)) : undefined} />
            <Stat
              label="Median pitch"
              value={d.median !== null ? name(Math.round(d.median)) : '—'}
              sub={d.median !== null ? `${formatCents((d.median - Math.round(d.median)) * 100)} · ${midiToHz(d.median).toFixed(0)} Hz` : undefined}
              tone="contour"
            />
            <Stat
              label="Tessitura"
              value={d.tessituraLo !== null ? `${name(d.tessituraLo)}–${name(d.tessituraHi)}` : '—'}
              sub="middle 80%"
            />
            <Stat label="Span" value={d.span !== null ? `${d.span} st` : '—'} sub={d.span !== null ? `${(d.span / 12).toFixed(1)} octaves` : undefined} />
            <Stat label="Sung time" value={formatClock(d.sungSeconds)} sub={`${d.validCount} notes`} tone="note" />
          </div>
          <p className="mt-2 text-[11px] leading-snug text-ink-3">
            Ignores {d.microCount} micro-glitch{d.microCount === 1 ? '' : 'es'} under {MICRO_NOTE_MS} ms. Intonation: {d.meanAbsCents?.toFixed(1) ?? '—'}¢ mean offset.
          </p>
        </>
      )}
    </Section>
  );
}

function CeilingSection() {
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const setCeiling = useStudio((s) => s.setVocalCeiling);
  const transpose = useStudio((s) => s.transpose);
  const setTranspose = useStudio((s) => s.setTranspose);
  const doc = useStudio((s) => s.doc);
  const model = useDisplayModel();
  const d = useMemo(() => (model ? computeDiagnostics(model.notes, ceiling) : null), [model, ceiling]);
  const fit = useMemo(() => (doc ? bestTransposeForCeiling(doc.notes, ceiling) : null), [doc, ceiling]);

  return (
    <Section title="Vocal ceiling">
      {d && (
        <div
          className={`mb-3 flex items-center justify-between rounded-md px-3 py-2.5 ring-1 ${
            d.aboveCount ? 'bg-alert/10 ring-alert/30' : 'bg-obsidian ring-line'
          }`}
          aria-live="polite"
        >
          <div>
            <div className={`text-[11px] ${d.aboveCount ? 'text-alert' : 'text-ink-3'}`}>Notes above ceiling</div>
            <div className="readout mt-0.5 text-[10.5px] text-ink-3">
              {d.aboveCount
                ? `${d.aboveSeconds.toFixed(1)} s · peak ${name(d.peakAbove)}${d.aboveMicro ? ` · ${d.aboveMicro} micro` : ''}`
                : `all at or below ${midiToNoteName(ceiling)}`}
            </div>
          </div>
          <div className={`readout flex items-center gap-1.5 text-[24px] font-semibold leading-none ${d.aboveCount ? 'text-alert' : 'text-ink-3'}`}>
            {d.aboveCount ? <AlertIcon size={15} /> : null}
            {d.aboveCount}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Lower ceiling by a semitone"
          onClick={() => setCeiling(ceiling - 1)}
          className="readout grid h-8 w-8 place-items-center rounded-md border border-line text-ink-2 hover:border-line-strong hover:text-ink"
        >
          −
        </button>
        <div className="flex h-8 flex-1 items-center justify-between rounded-md border border-alert/35 bg-alert/[0.06] px-3">
          <span className="readout text-[14px] font-semibold text-alert">{midiToNoteName(ceiling)}</span>
          <span className="readout text-[11.5px] text-ink-3">{formatHz(midiToHz(ceiling))}</span>
        </div>
        <button
          type="button"
          aria-label="Raise ceiling by a semitone"
          onClick={() => setCeiling(ceiling + 1)}
          className="readout grid h-8 w-8 place-items-center rounded-md border border-line text-ink-2 hover:border-line-strong hover:text-ink"
        >
          +
        </button>
      </div>
      <div className="mt-2 grid grid-cols-6 gap-1">
        {VOICE_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => setCeiling(p.midi)}
            title={`${p.label}: ${midiToNoteName(p.midi)}`}
            className={`rounded py-1 text-[10.5px] transition-colors ${
              ceiling === p.midi ? 'bg-raised text-ink ring-1 ring-line-strong' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-ink-3">Tip: drag the dashed line in the piano roll.</p>

      {d && d.headroom !== null && (
        <div className="mt-3 space-y-1.5 border-t border-line pt-3 text-[12px]">
          <div className="flex justify-between">
            <span className="text-ink-3">Headroom at {transpose ? `${signed(transpose)} st` : 'original key'}</span>
            <span className={`readout ${d.headroom < 0 ? 'text-alert' : 'text-ink-2'}`}>
              {d.headroom < 0 ? `${-d.headroom} st over` : `${d.headroom} st`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-3">Highest key that fits</span>
            {fit === null ? (
              <span className="readout text-alert">none within −6</span>
            ) : (
              <button
                type="button"
                onClick={() => setTranspose(fit)}
                disabled={fit === transpose}
                className="readout rounded-md border border-line px-2 py-0.5 text-ink-2 hover:border-contour/50 hover:text-contour disabled:border-transparent disabled:text-ink-3"
                title="Set the transposition to the highest key that keeps every note at or below the ceiling"
              >
                {fit === transpose ? `${signed(fit)} st (current)` : `Use ${signed(fit)} st`}
              </button>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

function LiveStatus() {
  const live = useStudio((s) => s.live);
  const dirty = useStudio(paramsDirty);
  if (live.running)
    return (
      <span className="flex items-center gap-1.5 text-[11px] text-contour">
        <span className="animate-pulse-dot h-1.5 w-1.5 rounded-full bg-contour" />
        {live.segmentOnly ? 'Re-segmenting…' : `Analyzing ${Math.round(live.progress * 100)}%`}
      </span>
    );
  if (live.pending || dirty)
    return (
      <span className="flex items-center gap-1.5 text-[11px] text-note">
        <span className="h-1.5 w-1.5 rounded-full bg-note" /> Pending
      </span>
    );
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
      <span className="h-1.5 w-1.5 rounded-full bg-ink-3/60" /> Live
    </span>
  );
}

function DetectionSection() {
  const params = useStudio((s) => s.params);
  const hasResult = useStudio((s) => !!s.result);
  const running = useStudio((s) => s.live.running);
  const progress = useStudio((s) => s.live.progress);
  const segmentOnly = useStudio((s) => s.live.segmentOnly);
  const edits = useStudio(editsOnCurrentAnalysis);
  const sr = useStudio((s) => s.audio?.analysisSampleRate ?? 22050);
  const [advanced, setAdvanced] = useState(false);
  const hopMs = (params.hopSize / sr) * 1000;
  const disabled = !hasResult;

  return (
    <Section title="Detection" aside={<LiveStatus />}>
      <div className="relative -mt-1 mb-3 h-[2px] overflow-hidden rounded-full bg-line/60">
        {running && (
          <div
            className="absolute inset-y-0 left-0 bg-contour transition-[width] duration-150"
            style={{ width: `${segmentOnly ? 100 : Math.max(4, progress * 100)}%` }}
          />
        )}
      </div>
      <div className="space-y-4">
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[12.5px] text-ink-2" title="Zero-phase biquad bandpass before tracking; also bounds the F0 search.">
              Vocal band
            </span>
            <span className="readout text-[12px] text-ink">
              {Math.round(params.minFreqHz)}–{Math.round(params.maxFreqHz)} <span className="text-ink-3">Hz</span>
            </span>
          </div>
          <LogRangeSlider
            min={40}
            max={2000}
            low={params.minFreqHz}
            high={params.maxFreqHz}
            ticks={[100, 200, 500, 1000]}
            disabled={disabled}
            labels={['Band low cutoff', 'Band high cutoff']}
            onChange={(lo, hi) => updateParams({ minFreqHz: lo, maxFreqHz: hi })}
          />
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <NumberField label="Low" unit="Hz" value={params.minFreqHz} min={40} max={1000} disabled={disabled} onChange={(v) => updateParams({ minFreqHz: v })} />
            <NumberField label="High" unit="Hz" value={params.maxFreqHz} min={150} max={2000} disabled={disabled} onChange={(v) => updateParams({ maxFreqHz: v })} />
          </div>
        </div>

        <SliderField
          label="Confidence threshold"
          hint="YIN dip threshold. Lower is stricter and marks more frames unvoiced."
          value={params.confidenceThreshold}
          min={0.05}
          max={0.4}
          step={0.01}
          disabled={disabled}
          readout={params.confidenceThreshold.toFixed(2)}
          onChange={(v) => updateParams({ confidenceThreshold: v })}
        />

        <SliderField
          label="Smoothing"
          hint="Median filter over the contour: removes jitter and octave blips, keeps vibrato."
          value={params.medianFilterWindow}
          min={1}
          max={15}
          step={2}
          disabled={disabled}
          readout={
            <>
              {params.medianFilterWindow} fr <span className="text-ink-3">· {Math.round(params.medianFilterWindow * hopMs)} ms</span>
            </>
          }
          onChange={(v) => updateParams({ medianFilterWindow: v })}
        />

        <SliderField
          label="Min note duration"
          hint="Re-segments notes only (fast); the contour is kept."
          value={params.minNoteDurationMs}
          min={20}
          max={300}
          step={5}
          disabled={disabled}
          readout={`${params.minNoteDurationMs} ms`}
          onChange={(v) => updateParams({ minNoteDurationMs: v })}
        />

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span className="text-[12.5px] text-ink-2">Hop size</span>
            <span className="readout text-[12px] text-ink">
              {hopMs.toFixed(1)} ms <span className="text-ink-3">· {Math.round(1000 / hopMs)} fps</span>
            </span>
          </div>
          <Segmented
            ariaLabel="Hop size in samples"
            value={params.hopSize}
            disabled={disabled}
            options={[64, 128, 256, 512].map((v) => ({ value: v, label: String(v) }))}
            onChange={(v) => updateParams({ hopSize: v })}
          />
        </div>

        <div>
          <button
            type="button"
            onClick={() => setAdvanced((a) => !a)}
            aria-expanded={advanced}
            className="flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink-2"
          >
            <ChevronIcon size={12} className={`transition-transform ${advanced ? 'rotate-90' : ''}`} />
            Advanced
          </button>
          {advanced && (
            <div className="mt-3 space-y-4">
              <SliderField
                label="Silence gate"
                hint="Frames this far below the loudest frame count as unvoiced."
                value={params.silenceGateDb}
                min={20}
                max={80}
                step={1}
                disabled={disabled}
                readout={`−${params.silenceGateDb} dB`}
                onChange={(v) => updateParams({ silenceGateDb: v })}
              />
              <SliderField
                label="Gap bridge"
                hint="Unvoiced dropouts up to this length don't split a note (re-segments only)."
                value={params.gapBridgeMs}
                min={0}
                max={120}
                step={5}
                disabled={disabled}
                readout={`${params.gapBridgeMs} ms`}
                onChange={(v) => updateParams({ gapBridgeMs: v })}
              />
            </div>
          )}
        </div>

        {edits > 0 && (
          <p className="rounded-md bg-note/[0.08] px-2.5 py-2 text-[11px] leading-snug text-note ring-1 ring-note/25">
            Changing detection replaces your {edits} note edit{edits === 1 ? '' : 's'}. Undo (Ctrl+Z) brings them back.
          </p>
        )}

        <Button variant="subtle" size="sm" onClick={resetParamsLive} disabled={disabled}>
          <ResetIcon size={13} /> Defaults
        </Button>
      </div>
    </Section>
  );
}

function SourceSection() {
  const audio = useStudio((s) => s.audio);
  if (!audio) {
    return (
      <Section title="Source">
        <p className="text-[12.5px] text-ink-3">Load a file to see its properties.</p>
      </Section>
    );
  }
  return (
    <Section title="Source">
      <KeyValue
        rows={[
          ['Format', fileExtension(audio.fileName).toUpperCase() || '—'],
          ['Duration', formatClock(audio.duration)],
          ['Sample rate', `${formatRate(audio.sourceSampleRate)}${audio.sourceRateKnown ? '' : ' (decoded)'}`],
          ...(audio.sourceRateKnown && audio.decodedSampleRate !== audio.sourceSampleRate
            ? ([['Playback', `${formatRate(audio.decodedSampleRate)} (device)`]] as [string, string][])
            : []),
          ['Channels', channelLabel(audio.sourceChannels)],
          ['Analysis', `${formatRate(audio.analysisSampleRate)} mono`],
          ['Size', formatBytes(audio.fileSizeBytes)],
        ]}
      />
    </Section>
  );
}

export function Inspector() {
  const open = useStudio((s) => s.inspectorOpen);
  const live = useStudio((s) => s.view === 'live');
  return (
    <aside
      aria-label="Inspector"
      aria-hidden={!open}
      inert={!open}
      className={`shrink-0 overflow-hidden border-l border-line bg-panel transition-[width] duration-200 ease-out ${open ? 'w-[300px]' : 'w-0 border-l-0'}`}
    >
      <div className="h-full w-[300px] overflow-y-auto">
        {live ? (
          <>
            <LiveInputSection />
            <CeilingSection />
          </>
        ) : (
          <>
            <DiagnosticsSection />
            <CeilingSection />
            <DetectionSection />
            <SourceSection />
          </>
        )}
      </div>
    </aside>
  );
}
