import { useEffect, useState } from 'react';
import { SENSITIVITY_DB } from '../../live/micPitch';
import { listInputs } from '../../services/liveMic';
import { useStudio } from '../../state/store';
import { NumberField, Section, Segmented } from '../ui/controls';

/** Inspector section shown in live view: input device, sensitivity, tuning reference. */
export function LiveInputSection() {
  const settings = useStudio((s) => s.liveSettings);
  const setLive = useStudio((s) => s.setLive);
  const mic = useStudio((s) => s.mic);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    let alive = true;
    const refresh = () => void listInputs().then((d) => alive && setInputs(d));
    refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => {
      alive = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
    };
  }, [mic.status]);

  return (
    <Section title="Live input">
      <div className="space-y-3.5">
        <div>
          <div className="mb-1 text-[11px] text-ink-3">Microphone</div>
          <select
            aria-label="Microphone"
            value={settings.deviceId ?? ''}
            onChange={(e) => setLive({ deviceId: e.target.value || null })}
            className="h-8 w-full rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink focus:border-contour/60 focus:outline-none"
          >
            <option value="">System default{mic.status === 'on' && !settings.deviceId && mic.label ? ` (${mic.label})` : ''}</option>
            {inputs
              .filter((d) => d.deviceId && d.deviceId !== 'default')
              .map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microphone ${i + 1}`}
                </option>
              ))}
          </select>
        </div>
        <div>
          <div className="mb-1 flex items-baseline justify-between text-[11px] text-ink-3">
            <span>Sensitivity</span>
            <span className="readout">gate {SENSITIVITY_DB[settings.sensitivity]} dBFS</span>
          </div>
          <Segmented
            ariaLabel="Sensitivity"
            value={settings.sensitivity}
            onChange={(sensitivity) => setLive({ sensitivity })}
            options={[
              { value: 'low', label: 'Low', title: 'Noisy room: ignores quieter sounds' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High', title: 'Quiet room or soft singing' },
            ]}
          />
          <p className="mt-1.5 text-[11px] leading-snug text-ink-3">Use Low in a noisy room, High for soft singing.</p>
        </div>
        <NumberField label="Tuning reference A4" unit="Hz" min={400} max={480} value={settings.a4} onChange={(a4) => setLive({ a4 })} />
        <p className="text-[11px] leading-snug text-ink-3">
          No echo cancellation, noise suppression or auto-gain, because they bend pitch. Headphones keep the reference tones (click a key) out of the mic.
        </p>
      </div>
    </Section>
  );
}
