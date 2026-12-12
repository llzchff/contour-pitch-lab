import { describe, expect, it } from 'vitest';
import { analyzePitch, DEFAULT_PARAMS } from '../src/dsp/analyze';
import { vocalBandpass } from '../src/dsp/biquad';
import { FFT } from '../src/dsp/fft';
import { medianFilterVoiced, trimEdgeJumps } from '../src/dsp/median';
import { formatCents, hzToMidi, midiToHz, midiToNoteName } from '../src/dsp/pitch';
import { YinDetector } from '../src/dsp/yin';
import { rms, sine, SR, voice } from './synth';

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

function medianVoicedHz(track: { freq: Float32Array }, from = 0, to = track.freq.length) {
  const v = Array.from(track.freq.slice(from, to)).filter((f) => f > 0).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

describe('pitch helpers', () => {
  it('converts between Hz, MIDI and note names', () => {
    expect(hzToMidi(440)).toBeCloseTo(69, 10);
    expect(midiToHz(60)).toBeCloseTo(261.6256, 3);
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(61)).toBe('C#4');
    expect(midiToNoteName(69)).toBe('A4');
    expect(midiToNoteName(47)).toBe('B2');
    expect(formatCents(-12.4)).toBe('−12¢');
    expect(formatCents(7)).toBe('+7¢');
  });
});

describe('FFT', () => {
  it('matches a naive DFT', () => {
    const n = 64;
    const re = new Float64Array(n).map((_, i) => Math.sin(i * 0.3) + 0.2 * Math.cos(i * 1.7));
    const im = new Float64Array(n);
    const ref = Array.from({ length: n }, (_, k) => {
      let r = 0;
      let m = 0;
      for (let t = 0; t < n; t++) {
        const a = (-2 * Math.PI * k * t) / n;
        r += re[t] * Math.cos(a);
        m += re[t] * Math.sin(a);
      }
      return [r, m];
    });
    new FFT(n).transform(re, im);
    for (let k = 0; k < n; k++) {
      expect(re[k]).toBeCloseTo(ref[k][0], 9);
      expect(im[k]).toBeCloseTo(ref[k][1], 9);
    }
  });
});

describe('vocal bandpass', () => {
  it('passes the vocal band and rejects rumble and hiss', () => {
    const steady = (x: Float32Array) => rms(x, 2000, x.length - 2000);
    const pass = steady(vocalBandpass(sine(300, 1), SR, 80, 1100)) / steady(sine(300, 1));
    const rumble = steady(vocalBandpass(sine(25, 1), SR, 80, 1100)) / steady(sine(25, 1));
    const hiss = steady(vocalBandpass(sine(5000, 1), SR, 80, 1100)) / steady(sine(5000, 1));
    expect(pass).toBeGreaterThan(0.9);
    expect(rumble).toBeLessThan(0.02);
    expect(hiss).toBeLessThan(0.02);
  });
});

describe('YIN detector', () => {
  it.each([82.41, 110, 196, 261.63, 440, 659.25, 880, 1046.5])('tracks a harmonic tone at %f Hz within 3 cents', (hz) => {
    const x = voice([{ midi: hzToMidi(hz), seconds: 0.5 }]);
    const yin = new YinDetector({ sampleRate: SR, minFreqHz: 80, maxFreqHz: 1100, threshold: 0.15 });
    const est = yin.detect(x, 4000);
    expect(est.voiced).toBe(true);
    expect(Math.abs(cents(est.freq, hz))).toBeLessThan(3);
    expect(est.aperiodicity).toBeLessThan(0.15);
  });

  it('does not jump an octave up when a formant boosts the 2nd harmonic', () => {
    // G4 sung on an open vowel: F1 sits on h2, and the 1.1 kHz low-pass removes h3+.
    for (const hz of [349.23, 392, 440]) {
      const n = Math.round(SR * 0.4);
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const p = (2 * Math.PI * hz * i) / SR;
        x[i] = 0.05 * Math.sin(p) + 0.6 * Math.sin(2 * p) + 0.25 * Math.sin(3 * p);
      }
      const res = analyzePitch(x, SR, DEFAULT_PARAMS);
      expect(res.notes).toHaveLength(1);
      expect(res.notes[0].midiNote).toBe(Math.round(hzToMidi(hz)));
    }
  });

  it('reports noise as unvoiced', () => {
    const x = voice([{ midi: null, seconds: 0.5 }], { noise: 0.5 });
    const yin = new YinDetector({ sampleRate: SR, minFreqHz: 80, maxFreqHz: 1100, threshold: 0.15 });
    let voiced = 0;
    for (let off = 0; off + yin.frameLength < x.length; off += 256) if (yin.detect(x, off).voiced) voiced++;
    expect(voiced).toBe(0);
  });
});

describe('median filter', () => {
  it('removes single-frame octave blips but keeps unvoiced gaps', () => {
    const v = new Float32Array([60, 60, 72, 60, 60, NaN, NaN, 62, 62, 62]);
    const out = medianFilterVoiced(v, 3);
    expect(Array.from(out.slice(0, 5))).toEqual([60, 60, 60, 60, 60]);
    expect(Number.isNaN(out[5])).toBe(true);
    expect(out[8]).toBe(62);
  });
});

describe('edge trimming', () => {
  it('drops wrong-octave frames at run edges but keeps scoops', () => {
    const v = new Float32Array([NaN, 79, 67, 67.1, 67, 67, 55, NaN, 60, 60.4, 60.8, 61, 61, 61, NaN]);
    trimEdgeJumps(v);
    expect(Number.isNaN(v[1])).toBe(true);
    expect(v[2]).toBe(67);
    expect(Number.isNaN(v[6])).toBe(true);
    expect(v[8]).toBe(60); // gradual scoop survives
  });
});

describe('full analysis pipeline', () => {
  it('finds a detached melody with correct names and timing', () => {
    const melody = [60, 62, 64, 67, 72];
    const segs = melody.flatMap((m) => [
      { midi: m, seconds: 0.4 },
      { midi: null, seconds: 0.12 },
    ]);
    const res = analyzePitch(voice(segs, { noise: 0.01 }), SR, DEFAULT_PARAMS);
    expect(res.notes.map((n) => n.noteName)).toEqual(['C4', 'D4', 'E4', 'G4', 'C5']);
    res.notes.forEach((n, i) => {
      expect(n.startTime).toBeCloseTo(i * 0.52, 1);
      expect(n.endTime - n.startTime).toBeGreaterThan(0.33);
      expect(Math.abs(n.avgCentsOffset)).toBeLessThan(5);
    });
    expect(res.summary.lowestMidi).toBe(60);
    expect(res.summary.highestMidi).toBe(72);
  });

  it('keeps a wide vibrato as one note and centres it', () => {
    const res = analyzePitch(voice([{ midi: 64, seconds: 1.5 }], { vibratoCents: 70, vibratoHz: 5.5 }), SR, DEFAULT_PARAMS);
    expect(res.notes).toHaveLength(1);
    expect(res.notes[0].noteName).toBe('E4');
    expect(Math.abs(res.notes[0].avgCentsOffset)).toBeLessThan(10);
    // The continuous contour must still carry the vibrato.
    const m = Array.from(res.track.midi).filter(Number.isFinite);
    expect(Math.max(...m) - Math.min(...m)).toBeGreaterThan(1.0);
  });

  it('splits a legato line with glides between notes', () => {
    const line = [57, 59, 60, 64, 62];
    const res = analyzePitch(
      voice(line.map((m) => ({ midi: m, seconds: 0.35 })), { glide: 0.04, vibratoCents: 20 }),
      SR,
      DEFAULT_PARAMS,
    );
    expect(res.notes.map((n) => n.midiNote)).toEqual(line);
    // Legato notes should be contiguous (no holes between blocks).
    for (let i = 1; i < res.notes.length; i++) {
      expect(res.notes[i].startTime - res.notes[i - 1].endTime).toBeLessThan(0.02);
    }
  });

  it('measures a flat singer in cents', () => {
    const res = analyzePitch(voice([{ midi: 69 - 0.3, seconds: 1 }]), SR, DEFAULT_PARAMS);
    expect(res.notes).toHaveLength(1);
    expect(res.notes[0].noteName).toBe('A4');
    expect(res.notes[0].avgCentsOffset).toBeGreaterThan(-34);
    expect(res.notes[0].avgCentsOffset).toBeLessThan(-26);
  });

  it('drops notes shorter than minNoteDurationMs', () => {
    const segs = [
      { midi: 60, seconds: 0.4 },
      { midi: null, seconds: 0.15 },
      { midi: 67, seconds: 0.04 }, // 40 ms staccato blip
      { midi: null, seconds: 0.15 },
      { midi: 64, seconds: 0.4 },
    ];
    const strict = analyzePitch(voice(segs), SR, { ...DEFAULT_PARAMS, minNoteDurationMs: 60 });
    expect(strict.notes.map((n) => n.noteName)).toEqual(['C4', 'E4']);
    const loose = analyzePitch(voice(segs), SR, { ...DEFAULT_PARAMS, minNoteDurationMs: 20 });
    expect(loose.notes.map((n) => n.noteName)).toEqual(['C4', 'G4', 'E4']);
  });

  it('produces no notes from noise and silence', () => {
    const res = analyzePitch(voice([{ midi: null, seconds: 1 }], { noise: 0.3 }), SR, DEFAULT_PARAMS);
    expect(res.notes).toHaveLength(0);
    expect(res.summary.voicedRatio).toBeLessThan(0.02);
  });

  it('frames are time-stamped on the hop grid and estimate tracks within a few cents', () => {
    const res = analyzePitch(voice([{ midi: 55, seconds: 1 }]), SR, DEFAULT_PARAMS);
    const { track } = res;
    expect(track.time[10]).toBeCloseTo((10 * DEFAULT_PARAMS.hopSize) / SR, 6);
    expect(Math.abs(cents(medianVoicedHz(track), midiToHz(55)))).toBeLessThan(2);
  });

  it('reports progress monotonically through every stage', () => {
    const stages: string[] = [];
    analyzePitch(voice([{ midi: 60, seconds: 0.5 }]), SR, DEFAULT_PARAMS, (s) => {
      if (stages[stages.length - 1] !== s) stages.push(s);
    });
    expect(stages).toEqual(['filtering', 'tracking', 'segmenting']);
  });
});
