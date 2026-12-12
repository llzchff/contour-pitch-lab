/**
 * Test-only JS rendering of the demo score (the shipped demo is rendered with
 * an OfflineAudioContext, which Node doesn't have). It follows the same
 * score, so it checks that the melody, tuning and range are what the
 * detector should find. The browser e2e checks the Web Audio rendering itself.
 */
import { DEMO_PHRASES } from '../src/audio/demo';

const FORMANTS = [
  { f: 730, bw: 90, gain: 1 },
  { f: 1090, bw: 110, gain: 0.55 },
  { f: 2440, bw: 160, gain: 0.25 },
];

function formantGain(hz: number): number {
  let g = 0.06;
  for (const { f, bw, gain } of FORMANTS) g += gain * Math.exp(-0.5 * ((hz - f) / bw) ** 2);
  return g;
}

export function synthesizeDemoReference(sampleRate = 44100): Float32Array {
  const notes = DEMO_PHRASES.flatMap((p) => p.notes);
  const lead = 0.25;
  const total = lead + notes.reduce((a, n) => a + n.dur + (n.gap ?? 0), 0) + 0.3;
  const out = new Float32Array(Math.ceil(total * sampleRate));
  let seed = 12345;
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  let t = lead;
  let phase = 0;
  let prev: number | null = null;
  for (const note of notes) {
    const start = Math.floor(t * sampleRate);
    const n = Math.floor(note.dur * sampleRate);
    const target = note.midi + (note.detuneCents ?? 0) / 100;
    let jitter = 0;
    const gains: number[] = [];
    for (let i = 0; i < n; i++) {
      const tt = i / sampleRate;
      let m = target;
      if (prev !== null && tt < 0.06) m = prev + (target - prev) * (0.5 - 0.5 * Math.cos((Math.PI * tt) / 0.06));
      if (note.vibrato && tt > 0.25) m += Math.min(1, (tt - 0.25) / 0.3) * 0.45 * Math.sin(2 * Math.PI * 5.6 * tt);
      jitter = 0.995 * jitter + 0.004 * rand();
      const f0 = 440 * Math.pow(2, (m - 69) / 12) * (1 + jitter * 0.02);
      phase += (2 * Math.PI * f0) / sampleRate;
      if (i % 64 === 0) {
        gains.length = 0;
        for (let k = 1; k * f0 < 5000; k++) gains.push(formantGain(k * f0) / Math.sqrt(k));
      }
      let v = 0;
      for (let k = 0; k < gains.length; k++) v += gains[k] * Math.sin((k + 1) * phase);
      const env = Math.min(1, tt / 0.03, (note.dur - tt) / 0.05);
      const idx = start + i;
      if (idx < out.length) out[idx] += 0.32 * v * Math.max(0, env) + 0.006 * rand() * env;
    }
    t += note.dur;
    prev = target;
    if (note.gap) {
      t += note.gap;
      prev = null;
    }
  }
  return out;
}
