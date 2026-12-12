import { describe, expect, it } from 'vitest';
import { buildPeakPyramid, computePeakLevel, pickPeakLevel } from '../src/dsp/peaks';
import { downmix, resample } from '../src/dsp/resample';
import { rms } from './synth';

const tone = (hz: number, sr: number, seconds: number) =>
  Float32Array.from({ length: Math.round(sr * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sr));

describe('resample', () => {
  it('keeps in-band tones intact when downsampling 44.1k → 22.05k', () => {
    const out = resample(tone(440, 44100, 1), 44100, 22050);
    expect(out.length).toBe(22050);
    expect(rms(out, 1000, 21000)).toBeCloseTo(0.5 / Math.SQRT2, 2);
    // Zero crossings ≈ 2 × 440 per second → frequency preserved.
    let zc = 0;
    for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 !== out[i] < 0) zc++;
    expect(Math.abs(zc - 880)).toBeLessThanOrEqual(2);
  });

  it('rejects content that would alias into the vocal band', () => {
    // 21.5 kHz at 44.1 kHz would fold to 550 Hz at 22.05 kHz without anti-aliasing.
    const out = resample(tone(21500, 44100, 1), 44100, 22050);
    expect(rms(out, 1000, 21000)).toBeLessThan(1e-4);
  });

  it('handles 48k and upsampling', () => {
    expect(resample(tone(300, 48000, 1), 48000, 22050).length).toBe(22050);
    expect(resample(tone(300, 16000, 1), 16000, 22050).length).toBe(22049);
  });
});

describe('downmix', () => {
  it('averages channels', () => {
    const m = downmix([new Float32Array([1, 0, -1]), new Float32Array([0, 1, -1])]);
    expect(Array.from(m)).toEqual([0.5, 0.5, -1]);
  });
});

describe('peaks', () => {
  it('captures min/max per bucket and builds a coarsening pyramid', () => {
    const pcm = new Float32Array(1000);
    pcm[10] = 0.9;
    pcm[500] = -0.7;
    const lvl = computePeakLevel(pcm, 100);
    expect(lvl.bucketCount).toBe(10);
    expect(lvl.data[1]).toBeCloseTo(0.9);
    expect(lvl.data[10]).toBeCloseTo(-0.7);

    const big = Float32Array.from({ length: 22050 * 60 }, (_, i) => Math.sin(i / 50));
    const pyr = buildPeakPyramid(big, 22050);
    expect(pyr.levels.length).toBeGreaterThan(2);
    expect(pyr.levels[pyr.levels.length - 1].bucketCount).toBeLessThanOrEqual(1024);
    const coarse = pyr.levels[pyr.levels.length - 1];
    expect(Math.max(...coarse.data)).toBeCloseTo(1, 2);
    expect(pickPeakLevel(pyr, 2000).bucketCount).toBeGreaterThanOrEqual(2000);
  });
});
