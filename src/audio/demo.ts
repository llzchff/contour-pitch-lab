/**
 * "Load demo vocal phrase": a short sung melody synthesised in the browser
 * with an OfflineAudioContext. No audio files, no URLs. The graph is:
 *
 *   glottal oscillator (PeriodicWave, ~1/k harmonics)
 *     ├─ frequency: legato glides, scoops into phrase starts
 *     └─ detune ← vibrato LFO (5.6 Hz, fades in on held notes)
 *               ← slow random drift (programmatic control buffer)
 *   → amplitude envelope (attacks, legato dips, releases, dynamics)
 *   → vowel formant bank (4 band-passes, "ah" / "oh" / "eh" per phrase)
 *     + a little direct "body" + breath noise (band-passed, inhales in gaps)
 *   → small room (damped feedback delays) → normalise to −3 dBFS
 *
 * The result is encoded as a 16-bit WAV File and goes through exactly the same
 * decode → worker → segmentation path as a dropped file.
 */

export interface DemoNote {
  midi: number;
  dur: number;
  /** Silence after the note (seconds). */
  gap?: number;
  vibrato?: boolean;
  /** Sung sharp (+) or flat (−) of the target. */
  detuneCents?: number;
}

type Vowel = 'a' | 'o' | 'e';

/** Four phrases; a few notes sit above C5, some are sung slightly out of tune. */
export const DEMO_PHRASES: { vowel: Vowel; notes: DemoNote[] }[] = [
  {
    vowel: 'a',
    notes: [
      { midi: 57, dur: 0.42 },
      { midi: 60, dur: 0.42 },
      { midi: 64, dur: 0.55, detuneCents: -12 },
      { midi: 62, dur: 0.3 },
      { midi: 64, dur: 0.3 },
      { midi: 67, dur: 1.0, vibrato: true, gap: 0.28 },
    ],
  },
  {
    vowel: 'o',
    notes: [
      { midi: 69, dur: 0.4, detuneCents: 15 },
      { midi: 67, dur: 0.4 },
      { midi: 64, dur: 0.4 },
      { midi: 62, dur: 0.9, vibrato: true, gap: 0.32 },
    ],
  },
  {
    vowel: 'a',
    notes: [
      { midi: 64, dur: 0.34 },
      { midi: 67, dur: 0.34 },
      { midi: 72, dur: 0.5 },
      { midi: 74, dur: 0.42, detuneCents: -18 },
      { midi: 76, dur: 1.1, vibrato: true, gap: 0.24 },
    ],
  },
  {
    vowel: 'e',
    notes: [
      { midi: 74, dur: 0.36 },
      { midi: 72, dur: 0.36 },
      { midi: 69, dur: 0.5 },
      { midi: 67, dur: 1.3, vibrato: true, detuneCents: -22, gap: 0.4 },
    ],
  },
];

/** The melody as MIDI numbers (what the detector should find). */
export const DEMO_MELODY = DEMO_PHRASES.flatMap((p) => p.notes.map((n) => n.midi));

export const DEMO_SAMPLE_RATE = 44100;
const LEAD_IN = 0.25;
const TAIL = 0.45;

/** [frequency, bandwidth, gain] for F1–F4. */
const VOWELS: Record<Vowel, [number, number, number][]> = {
  a: [[760, 90, 1], [1150, 100, 0.55], [2700, 140, 0.24], [3500, 180, 0.1]],
  o: [[520, 80, 1], [880, 90, 0.5], [2650, 140, 0.18], [3400, 180, 0.08]],
  e: [[560, 80, 1], [1750, 110, 0.42], [2550, 140, 0.24], [3500, 180, 0.1]],
};

/** Deterministic PRNG so the demo sounds (and analyses) the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export function demoDuration(): number {
  return LEAD_IN + DEMO_PHRASES.reduce((a, p) => a + p.notes.reduce((b, n) => b + n.dur + (n.gap ?? 0), 0), 0) + TAIL;
}

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

export async function renderDemoPhrase(sampleRate = DEMO_SAMPLE_RATE): Promise<AudioBuffer> {
  const Ctor: OfflineCtor | undefined =
    (globalThis as { OfflineAudioContext?: OfflineCtor }).OfflineAudioContext ??
    (globalThis as { webkitOfflineAudioContext?: OfflineCtor }).webkitOfflineAudioContext;
  if (!Ctor) throw new Error('This browser has no OfflineAudioContext, so the demo phrase cannot be synthesised.');
  const total = demoDuration();
  const ctx = new Ctor(1, Math.ceil(total * sampleRate), sampleRate);
  const rand = rng(20261210);

  // ── source: glottal-ish pulse train ──
  const H = 64;
  const real = new Float32Array(H + 1);
  const imag = new Float32Array(H + 1);
  for (let k = 1; k <= H; k++) imag[k] = (k % 2 ? 1 : 0.82) / k ** 1.05;
  const src = ctx.createOscillator();
  src.setPeriodicWave(ctx.createPeriodicWave(real, imag));

  // ── vibrato: LFO → depth (cents) → detune ──
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 5.6;
  const vibDepth = ctx.createGain();
  vibDepth.gain.value = 0;
  lfo.connect(vibDepth).connect(src.detune);

  // ── slow pitch drift: a smoothed random walk played as a control signal ──
  const ctlRate = 3000;
  const drift = ctx.createBuffer(1, Math.ceil(total * ctlRate), ctlRate);
  const dd = drift.getChannelData(0);
  let w = 0;
  let sm = 0;
  for (let i = 0; i < dd.length; i++) {
    w = 0.9995 * w + (rand() - 0.5) * 0.06;
    sm += (w - sm) * 0.004;
    dd[i] = sm;
  }
  const driftSrc = ctx.createBufferSource();
  driftSrc.buffer = drift;
  const driftDepth = ctx.createGain();
  driftDepth.gain.value = 9; // ≈ ±9 ¢ at full swing
  driftSrc.connect(driftDepth).connect(src.detune);

  // ── amplitude envelope ──
  const amp = ctx.createGain();
  amp.gain.value = 0;
  src.connect(amp);

  // ── vowel formant bank + direct body ──
  const sum = ctx.createGain();
  const formants = VOWELS.a.map(([f, bw, g]) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = f / bw;
    const gain = ctx.createGain();
    gain.gain.value = g * 2.2;
    amp.connect(bp).connect(gain).connect(sum);
    return { bp, gain };
  });
  const body = ctx.createBiquadFilter();
  body.type = 'lowpass';
  body.frequency.value = 1400;
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = 0.16;
  amp.connect(body).connect(bodyGain).connect(sum);

  // ── breath: band-passed noise, a whisper under notes and inhales in gaps ──
  const noise = ctx.createBuffer(1, Math.ceil(total * sampleRate), sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noise;
  const breathBp = ctx.createBiquadFilter();
  breathBp.type = 'bandpass';
  breathBp.frequency.value = 2600;
  breathBp.Q.value = 0.7;
  const breath = ctx.createGain();
  breath.gain.value = 0;
  noiseSrc.connect(breathBp).connect(breath).connect(sum);

  // ── small room: three damped feedback delays (deterministic, unlike a convolver
  //    whose long-IR stages run on a background thread) ──
  const dry = ctx.createGain();
  dry.gain.value = 1;
  sum.connect(dry).connect(ctx.destination);
  const wet = ctx.createGain();
  wet.gain.value = 0.07;
  wet.connect(ctx.destination);
  for (const [ms, fb] of [[23, 0.42], [37, 0.36], [53, 0.3]] as const) {
    const d = ctx.createDelay(0.1);
    d.delayTime.value = ms / 1000;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3200;
    const g = ctx.createGain();
    g.gain.value = fb;
    sum.connect(d);
    d.connect(damp).connect(g).connect(d); // feedback loop (the delay breaks the cycle)
    damp.connect(wet);
  }

  // ── score → automation ──
  const f = src.frequency;
  let t = LEAD_IN;
  f.setValueAtTime(hz(DEMO_PHRASES[0].notes[0].midi), 0);
  for (const phrase of DEMO_PHRASES) {
    VOWELS[phrase.vowel].forEach(([freq, bw, g], i) => {
      formants[i].bp.frequency.setTargetAtTime(freq, t - 0.05, 0.03);
      formants[i].bp.Q.setTargetAtTime(freq / bw, t - 0.05, 0.03);
      formants[i].gain.gain.setTargetAtTime(g * 2.2, t - 0.05, 0.03);
    });
    let prev: number | null = null;
    phrase.notes.forEach((n, idx) => {
      const target = hz(n.midi + (n.detuneCents ?? 0) / 100);
      const level = 0.62 + 0.3 * ((n.midi - 55) / 22) + (rand() - 0.5) * 0.06;
      if (prev === null) {
        // Phrase start: scoop up from ~70 ¢ below with a soft attack.
        f.setValueAtTime(target * 2 ** (-0.7 / 12), t);
        f.exponentialRampToValueAtTime(target, t + 0.09);
        amp.gain.setValueAtTime(0, t);
        amp.gain.linearRampToValueAtTime(level, t + 0.04);
        breath.gain.setValueAtTime(0.0, t);
        breath.gain.linearRampToValueAtTime(0.012, t + 0.05);
      } else {
        // Legato: glide from the previous note; a slight dip in level at the change.
        f.setValueAtTime(prev, t);
        f.exponentialRampToValueAtTime(target, t + 0.06);
        amp.gain.linearRampToValueAtTime(level * 0.82, t + 0.015);
        amp.gain.linearRampToValueAtTime(level, t + 0.07);
      }
      if (n.vibrato) {
        lfo.frequency.setValueAtTime(5.3 + rand() * 0.6, t);
        vibDepth.gain.setValueAtTime(0, t + 0.25);
        vibDepth.gain.linearRampToValueAtTime(42, t + 0.55);
        vibDepth.gain.setValueAtTime(42, t + n.dur - 0.08);
        vibDepth.gain.linearRampToValueAtTime(0, t + n.dur);
      }
      t += n.dur;
      prev = target;
      if (n.gap || idx === phrase.notes.length - 1) {
        amp.gain.setValueAtTime(level, t - 0.07);
        amp.gain.linearRampToValueAtTime(0, t);
        breath.gain.setValueAtTime(0.012, t - 0.07);
        breath.gain.linearRampToValueAtTime(0, t);
        const gap = n.gap ?? 0;
        if (gap > 0.15) {
          // Inhale before the next phrase.
          const a = t + gap * 0.25;
          breath.gain.setValueAtTime(0, a);
          breath.gain.linearRampToValueAtTime(0.05, a + gap * 0.3);
          breath.gain.linearRampToValueAtTime(0, a + gap * 0.6);
        }
        t += gap;
      }
    });
  }

  for (const node of [src, lfo, driftSrc, noiseSrc]) node.start(0);
  const out = await ctx.startRendering();

  // Normalise to −3 dBFS.
  const data = out.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak > 0) {
    const g = 0.708 / peak;
    for (let i = 0; i < data.length; i++) data[i] *= g;
  }
  return out;
}

/** 16-bit PCM mono WAV encoder. */
export function encodeWav(pcm: Float32Array, sampleRate: number): ArrayBuffer {
  const bytes = pcm.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

export const DEMO_FILE_NAME = 'demo-vocal-phrase.wav';

/** Synthesises the phrase and wraps it as a WAV File. */
export async function createDemoFile(): Promise<File> {
  const buffer = await renderDemoPhrase();
  return new File([encodeWav(buffer.getChannelData(0), buffer.sampleRate)], DEMO_FILE_NAME, { type: 'audio/wav' });
}
