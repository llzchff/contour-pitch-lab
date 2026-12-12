import { expect, it } from 'vitest';
import { DEMO_MELODY, demoDuration, encodeWav } from '../src/audio/demo';
import { analyzePitch, ANALYSIS_SAMPLE_RATE, DEFAULT_PARAMS } from '../src/dsp/analyze';
import { resample } from '../src/dsp/resample';
import { synthesizeDemoReference } from './demoReference';

it('the demo score is detectable end-to-end (44.1k → 22.05k → YIN → notes)', () => {
  const pcm = resample(synthesizeDemoReference(44100), 44100, ANALYSIS_SAMPLE_RATE);
  const res = analyzePitch(pcm, ANALYSIS_SAMPLE_RATE, DEFAULT_PARAMS);
  expect(res.notes.map((n) => n.midiNote)).toEqual(DEMO_MELODY);
  expect(DEMO_MELODY).toEqual([57, 60, 64, 62, 64, 67, 69, 67, 64, 62, 64, 67, 72, 74, 76, 74, 72, 69, 67]);
  const last = res.notes[res.notes.length - 1];
  expect(last.avgCentsOffset).toBeLessThan(-10); // sung 22 ¢ flat
  expect(res.summary.highestMidi).toBe(76);
  expect(demoDuration()).toBeGreaterThan(11);
  expect(demoDuration()).toBeLessThan(13);
});

it('encodes a valid 16-bit mono WAV header', () => {
  const wav = new DataView(encodeWav(new Float32Array([0, 1, -1]), 44100));
  const tag = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => wav.getUint8(o + i)));
  expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
  expect(wav.getUint32(40, true)).toBe(6);
  expect([wav.getInt16(44, true), wav.getInt16(46, true), wav.getInt16(48, true)]).toEqual([0, 32767, -32768]);
});
