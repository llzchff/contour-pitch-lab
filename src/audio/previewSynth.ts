import { getAudioContext } from './decoder';
import { midiToHz } from '../dsp/pitch';

/**
 * Low-latency reference tone for the piano keyboard: a soft PeriodicWave
 * oscillator (fundamental + a little 2nd/3rd harmonic) shaped by an ADSR gain
 * envelope. Voices start at the next render quantum; release uses
 * setTargetAtTime from the held value, so there are no clicks.
 */

const ATTACK = 0.008;
const DECAY_TC = 0.09;
const SUSTAIN = 0.55;
const RELEASE_TC = 0.07;
const PEAK = 0.22;

interface Voice {
  osc: OscillatorNode;
  gain: GainNode;
}

export class PreviewSynth {
  private voices = new Map<number, Voice>();
  private wave: PeriodicWave | null = null;
  private bus: GainNode | null = null;

  /** Notes currently held (for keyboard highlighting). */
  get held(): number[] {
    return [...this.voices.keys()];
  }

  noteOn(midi: number, velocity = 1): void {
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    this.noteOff(midi);
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this.getWave(ctx));
    osc.frequency.value = midiToHz(midi);
    const gain = ctx.createGain();
    const peak = PEAK * velocity;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + ATTACK);
    gain.gain.setTargetAtTime(peak * SUSTAIN, t + ATTACK, DECAY_TC);
    osc.connect(gain).connect(this.getBus(ctx));
    osc.start(t);
    this.voices.set(midi, { osc, gain });
  }

  noteOff(midi: number): void {
    const v = this.voices.get(midi);
    if (!v) return;
    this.voices.delete(midi);
    const ctx = getAudioContext();
    const t = ctx.currentTime;
    const g = v.gain.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t);
    else {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
    }
    g.setTargetAtTime(0, t, RELEASE_TC);
    v.osc.stop(t + RELEASE_TC * 8);
    v.osc.onended = () => {
      v.osc.disconnect();
      v.gain.disconnect();
    };
  }

  /** Short one-shot (e.g. auditioning a note block). */
  blip(midi: number, seconds = 0.45): void {
    this.noteOn(midi);
    setTimeout(() => this.noteOff(midi), seconds * 1000);
  }

  allOff(): void {
    [...this.voices.keys()].forEach((m) => this.noteOff(m));
  }

  private getWave(ctx: AudioContext): PeriodicWave {
    if (!this.wave) {
      const imag = new Float32Array([0, 1, 0.3, 0.12, 0.04, 0.015]);
      this.wave = ctx.createPeriodicWave(new Float32Array(imag.length), imag);
    }
    return this.wave;
  }

  private getBus(ctx: AudioContext): GainNode {
    if (!this.bus) {
      this.bus = ctx.createGain();
      this.bus.gain.value = 1;
      this.bus.connect(ctx.destination);
    }
    return this.bus;
  }

  /** For analysis/tests. */
  get output(): AudioNode {
    return this.getBus(getAudioContext());
  }
}

export const previewSynth = new PreviewSynth();
