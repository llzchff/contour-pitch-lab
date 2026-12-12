import { useEffect, useRef } from 'react';
import { midiToNoteName } from '../../dsp/pitch';
import { IN_TUNE_CENTS, LivePitchRenderer, type LiveOverlay } from '../../live/liveRenderer';
import { micEngine } from '../../live/micPitch';
import { exitLive, liveHandle, startMic, stopMic, toggleMic } from '../../services/liveMic';
import { useStudio } from '../../state/store';
import { ViewTabs } from '../roll/RollToolbar';
import { Button, IconButton, Segmented } from '../ui/controls';
import { AlertIcon, LockIcon, MicIcon } from '../ui/icons';

/**
 * Live pitch from the microphone: a horizontal line across the screen follows
 * the sung pitch, with its values on it, over a scrolling trail.
 */
export function LiveView() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const refs = {
    note: useRef<HTMLSpanElement>(null),
    cents: useRef<HTMLSpanElement>(null),
    hz: useRef<HTMLSpanElement>(null),
    state: useRef<HTMLSpanElement>(null),
    needle: useRef<HTMLDivElement>(null),
    meter: useRef<HTMLDivElement>(null),
    level: useRef<HTMLDivElement>(null),
    above: useRef<HTMLDivElement>(null),
    statRange: useRef<HTMLSpanElement>(null),
    statTune: useRef<HTMLSpanElement>(null),
    statTime: useRef<HTMLSpanElement>(null),
  };
  const settings = useStudio((s) => s.liveSettings);
  const setLive = useStudio((s) => s.setLive);
  const ceiling = useStudio((s) => s.vocalCeilingMidi);
  const mic = useStudio((s) => s.mic);

  // Renderer lifecycle; the mic runs only while this view is open.
  useEffect(() => {
    const overlay = Object.fromEntries(Object.entries(refs).map(([k, r]) => [k, r.current!])) as unknown as LiveOverlay;
    const r = new LivePitchRenderer(canvas.current!, overlay, micEngine);
    r.onFollowChange = (follow) => useStudio.getState().setLive({ follow });
    liveHandle.renderer = r;
    const el = box.current!;
    const ro = new ResizeObserver(([e]) => r.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(el);
    r.resize(el.clientWidth, el.clientHeight);
    if (useStudio.getState().mic.status !== 'on') void startMic();
    return () => {
      ro.disconnect();
      r.destroy();
      if (liveHandle.renderer === r) liveHandle.renderer = null;
      stopMic();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    liveHandle.renderer?.setSettings({ response: settings.response, trailSeconds: settings.trailSeconds, follow: settings.follow, ceiling });
  }, [settings.response, settings.trailSeconds, settings.follow, ceiling]);

  const hasResult = useStudio((s) => !!s.result && s.status === 'ready');
  const on = mic.status === 'on';

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        {hasResult && (
          <>
            <ViewTabs />
            <div className="mx-1 h-5 w-px bg-line" />
          </>
        )}
        <Button variant={on ? 'subtle' : 'primary'} size="sm" onClick={toggleMic} title="Start / stop listening (Space)" aria-pressed={on}>
          {on ? <span className="h-2 w-2 animate-pulse rounded-full bg-alert" /> : <MicIcon size={13} />}
          {on ? 'Listening' : mic.status === 'requesting' ? 'Waiting for permission…' : 'Start microphone'}
        </Button>
        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-obsidian" title="Input level" aria-label="Input level" role="meter">
          <div ref={refs.level} className="h-full w-full origin-left rounded-full bg-[#4A5266]" style={{ transform: 'scaleX(0)' }} />
        </div>
        <div className="mx-1 h-5 w-px bg-line" />
        <span className="text-[11px] text-ink-3">Response</span>
        <div className="w-[176px]">
          <Segmented
            ariaLabel="Response"
            value={settings.response}
            onChange={(response) => setLive({ response })}
            options={[
              { value: 'fast', label: 'Fast', title: 'Shows every wobble' },
              { value: 'smooth', label: 'Smooth' },
              { value: 'steady', label: 'Steady', title: 'Calms vibrato' },
            ]}
          />
        </div>
        <span className="ml-1 text-[11px] text-ink-3">Trail</span>
        <div className="w-[118px]">
          <Segmented
            ariaLabel="Trail length"
            value={settings.trailSeconds}
            onChange={(trailSeconds) => setLive({ trailSeconds })}
            options={[5, 10, 20].map((v) => ({ value: v, label: `${v}s` }))}
          />
        </div>
        <div className="mx-1 h-5 w-px bg-line" />
        <Button size="sm" variant={settings.follow ? 'subtle' : 'ghost'} aria-pressed={settings.follow} onClick={() => setLive({ follow: !settings.follow })} title="Keep the pitch line in view">
          Follow
        </Button>
        <Button size="sm" variant="ghost" onClick={() => liveHandle.renderer?.recenter()} title="Centre the view on your voice (F)">
          Centre
        </Button>
        <IconButton label="Show fewer notes (+)" onClick={() => liveHandle.renderer?.zoom(1 / 1.25)}>
          <span className="text-[15px] leading-none">+</span>
        </IconButton>
        <IconButton label="Show more notes (−)" onClick={() => liveHandle.renderer?.zoom(1.25)}>
          <span className="text-[15px] leading-none">−</span>
        </IconButton>
        <div className="flex-1" />
        <Button size="sm" variant="subtle" onClick={exitLive} title="Leave live view (Esc)">
          Done
        </Button>
      </div>

      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas ref={canvas} className="absolute inset-0 touch-none" aria-label="Live pitch display" />

        {/* Big readout: readable from a distance while singing. */}
        <div className="pointer-events-none absolute left-[82px] top-3 w-[244px] rounded-xl border border-line-strong bg-panel/90 px-4 pb-3 pt-2.5 shadow-[0_12px_32px_-14px_rgb(0_0_0/0.8)] backdrop-blur">
          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">
            <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-[#34D399]' : 'bg-ink-3'}`} />
            <span ref={refs.state} />
          </div>
          <div className="mt-0.5 flex items-baseline gap-3">
            <span ref={refs.note} className="readout text-[60px] font-semibold leading-[1.05] tracking-tight text-ink" data-testid="live-note">
              —
            </span>
            <div className="flex flex-col">
              <span ref={refs.cents} className="readout text-[19px] font-semibold leading-tight" data-testid="live-cents" />
              <span ref={refs.hz} className="readout text-[13px] text-ink-2" data-testid="live-hz" />
            </div>
          </div>
          <div ref={refs.meter} className="relative mt-2 h-3 rounded-full bg-obsidian" aria-hidden>
            <div className="absolute inset-y-0 left-[40%] w-[20%] rounded-full bg-[#34D399]/20" />
            {[0, 25, 50, 75, 100].map((p) => (
              <div key={p} className="absolute top-0 h-full w-px bg-line-strong" style={{ left: `${p}%` }} />
            ))}
            <div ref={refs.needle} className="absolute -top-[3px] left-1/2 -ml-[1.5px] h-[18px] w-[3px] rounded-full bg-[#4A5266] transition-transform duration-75" />
          </div>
          <div className="readout mt-1 flex justify-between text-[9.5px] text-ink-3">
            <span>−50¢</span>
            <span>in tune ±10¢</span>
            <span>+50¢</span>
          </div>
          <div ref={refs.above} style={{ display: 'none' }} className="mt-2 rounded-md border border-alert/40 bg-alert/10 px-2 py-1 text-[11px] font-medium text-alert">
            Above your ceiling ({midiToNoteName(ceiling)})
          </div>
        </div>

        {/* Session stats. */}
        <div className="absolute bottom-[30px] left-[82px] flex items-center gap-3 rounded-lg border border-line bg-panel/90 px-3 py-1.5 text-[11.5px] text-ink-3 backdrop-blur">
          <span>
            Range <span ref={refs.statRange} className="readout text-ink" data-testid="live-range" />
          </span>
          <span className="h-3 w-px bg-line" />
          <span title={`Share of sung time within ±${IN_TUNE_CENTS}¢ of a semitone`}>
            In tune <span ref={refs.statTune} className="readout text-ink" />
          </span>
          <span className="h-3 w-px bg-line" />
          <span>
            Singing <span ref={refs.statTime} className="readout text-ink" />
          </span>
          <button type="button" onClick={() => liveHandle.renderer?.clear()} className="ml-1 rounded px-1.5 py-0.5 text-[11px] text-ink-2 hover:bg-raised hover:text-ink">
            Reset
          </button>
        </div>

        <div className="pointer-events-none absolute bottom-[30px] right-[54px] flex items-center gap-1.5 text-[11px] text-ink-3">
          <LockIcon size={11} /> Analysed in this tab. Nothing is recorded or sent.
        </div>

        {(mic.status === 'denied' || mic.status === 'unavailable' || mic.status === 'error') && (
          <div className="absolute inset-0 grid place-items-center bg-obsidian/70 p-6 backdrop-blur-[2px]">
            <div className="w-full max-w-[460px] rounded-xl border border-alert/30 bg-panel p-6" role="alert">
              <div className="flex items-center gap-2 text-alert">
                <AlertIcon size={16} />
                <span className="text-[14px] font-semibold">{mic.status === 'denied' ? 'Microphone blocked' : 'Microphone unavailable'}</span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{mic.error}</p>
              <div className="mt-5 flex gap-2">
                <Button variant="primary" onClick={() => void startMic()}>
                  Try again
                </Button>
                <Button variant="subtle" onClick={exitLive}>
                  Back
                </Button>
              </div>
            </div>
          </div>
        )}
        {mic.status === 'requesting' && (
          <div className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-[13px] text-ink-2">
            Allow microphone access in your browser’s prompt to start.
          </div>
        )}
      </div>
    </div>
  );
}
