import { describe, expect, it } from 'vitest';
import { YinDetector } from '../src/dsp/yin';
import { describeMicError, MicPitchEngine } from '../src/live/micPitch';

const SR = 48000;

/** An engine wired to a stand-in analyser that serves whatever signal the test sets. */
function rig() {
  const engine = new MicPitchEngine();
  const yin = new YinDetector({ sampleRate: SR, minFreqHz: 65, maxFreqHz: 1250, threshold: 0.18, integrationSeconds: 0.02 });
  let hz = 0;
  let amp = 0.3;
  let phase = 0;
  const analyser = {
    getFloatTimeDomainData(buf: Float32Array) {
      for (let i = 0; i < buf.length; i++) {
        phase += (2 * Math.PI * hz) / SR;
        let v = 0;
        for (let k = 1; k <= 8; k++) v += Math.sin(k * phase) / k;
        buf[i] = hz ? amp * v : 0;
      }
    },
  };
  Object.assign(engine as unknown as Record<string, unknown>, { analyser, yin, buf: new Float32Array(2048), stream: {} });
  return {
    engine,
    sing: (f: number, a = 0.3) => {
      hz = f;
      amp = a;
    },
  };
}

describe('live mic pitch engine', () => {
  it('reads sung pitch to within a cent, against the A4 reference', () => {
    const { engine, sing } = rig();
    sing(220);
    let s = engine.sample(0);
    expect(s.midi).toBeCloseTo(57, 1);
    sing(440 * 2 ** ((60 + 0.2 - 69) / 12)); // C4 +20 ¢
    for (let i = 1; i <= 5; i++) s = engine.sample(i / 60);
    expect((s.midi - 60) * 100).toBeCloseTo(20, 0);
    engine.a4 = 442;
    s = engine.sample(0.2);
    expect((s.midi - 60) * 100).toBeLessThan(20); // the same Hz is flatter against A4 = 442
  });

  it('gates silence and quiet noise', () => {
    const { engine, sing } = rig();
    sing(0);
    expect(Number.isNaN(engine.sample(0).midi)).toBe(true);
    sing(220, 0.001); // about −63 dBFS, under the medium gate (−48)
    expect(Number.isNaN(engine.sample(0.02).midi)).toBe(true);
    engine.gateDb = -70; // high sensitivity
    expect(engine.sample(0.04).midi).toBeCloseTo(57, 1);
  });

  it('drops a one-frame octave blip but keeps real note changes and vibrato', () => {
    const { engine, sing } = rig();
    sing(220);
    for (let i = 0; i < 4; i++) engine.sample(i / 60);
    sing(440); // a single octave-up frame
    expect(engine.sample(4 / 60).midi).toBeCloseTo(57, 1);
    // A real change to a new note arrives within a few frames.
    sing(330);
    const outs = [5, 6, 7, 8].map((i) => engine.sample(i / 60).midi);
    expect(outs[outs.length - 1]).toBeCloseTo(57 + 12 * Math.log2(330 / 220), 1);
    // Small moves (vibrato-sized) pass through unmedianed.
    sing(330 * 2 ** (0.35 / 12));
    expect(engine.sample(9 / 60).midi - 64.02).toBeGreaterThan(0.3);
  });

  it('explains microphone failures in plain words', () => {
    expect(describeMicError({ name: 'NotAllowedError' }).status).toBe('denied');
    expect(describeMicError({ name: 'NotFoundError' }).message).toMatch(/No microphone/);
    expect(describeMicError({ name: 'NotReadableError' }).message).toMatch(/busy/);
  });
});
