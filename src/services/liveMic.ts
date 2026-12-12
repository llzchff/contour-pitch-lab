/**
 * Live pitch mode: microphone lifecycle and view switching. The live view
 * starts the mic when it opens and stops it when it closes, so the browser's
 * "microphone in use" indicator is only on while you're in that view.
 */
import { player } from '../audio/playback/engine';
import type { LivePitchRenderer } from '../live/liveRenderer';
import { describeMicError, micEngine, SENSITIVITY_DB } from '../live/micPitch';
import { useStudio } from '../state/store';

/** The mounted live renderer (for shortcuts and debugging). */
export const liveHandle: { renderer: LivePitchRenderer | null } = { renderer: null };

let token = 0;

micEngine.onEnded = () =>
  useStudio.setState({ mic: { status: 'error', error: 'The microphone stopped (unplugged, or access was revoked).', label: null } });

// Settings apply to a running engine at once; a new input device restarts it.
useStudio.subscribe((s, prev) => {
  micEngine.a4 = s.liveSettings.a4;
  micEngine.gateDb = SENSITIVITY_DB[s.liveSettings.sensitivity];
  if (s.liveSettings.deviceId !== prev.liveSettings.deviceId && micEngine.active) void startMic();
});

export async function startMic(): Promise<void> {
  const mine = ++token;
  const { liveSettings } = useStudio.getState();
  micEngine.a4 = liveSettings.a4;
  micEngine.gateDb = SENSITIVITY_DB[liveSettings.sensitivity];
  if (player.isPlaying) player.pause(); // the speakers would sing into the mic
  useStudio.setState({ mic: { status: 'requesting', error: null, label: null } });
  try {
    const { label } = await micEngine.start(liveSettings.deviceId);
    if (mine !== token) {
      micEngine.stop(); // stopped (or restarted) while the permission prompt was open
      return;
    }
    useStudio.setState({ mic: { status: 'on', error: null, label } });
  } catch (err) {
    if (mine !== token) return;
    const e = describeMicError(err);
    useStudio.setState({ mic: { status: e.status, error: e.message, label: null } });
  }
}

export function stopMic(): void {
  token++;
  micEngine.stop();
  useStudio.setState({ mic: { status: 'off', error: null, label: null } });
}

export function toggleMic(): void {
  const st = useStudio.getState().mic.status;
  if (st === 'on' || st === 'requesting') stopMic();
  else void startMic();
}

export function enterLive(): void {
  useStudio.getState().setView('live');
}

export function exitLive(): void {
  const s = useStudio.getState();
  if (s.view === 'live') s.setView(s.prevView);
}

export function toggleLive(): void {
  if (useStudio.getState().view === 'live') exitLive();
  else enterLive();
}

/** Audio inputs (labels appear once mic permission has been granted). */
export async function listInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}
