import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/audio/demo';
import { sniffSampleRate } from '../src/audio/sniff';

describe('native sample-rate sniffing', () => {
  it('reads WAV fmt chunks', () => {
    expect(sniffSampleRate(new Uint8Array(encodeWav(new Float32Array(10), 48000)))).toBe(48000);
    expect(sniffSampleRate(new Uint8Array(encodeWav(new Float32Array(10), 22050)))).toBe(22050);
  });

  it('reads FLAC STREAMINFO', () => {
    const b = new Uint8Array(42);
    b.set([0x66, 0x4c, 0x61, 0x43]); // fLaC
    const sr = 96000; // 20 bits starting at byte 18
    b[18] = (sr >> 12) & 0xff;
    b[19] = (sr >> 4) & 0xff;
    b[20] = (sr & 0xf) << 4;
    expect(sniffSampleRate(b)).toBe(96000);
  });

  it('reads MPEG audio frame headers after an ID3 tag', () => {
    const b = new Uint8Array(64);
    b.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10]); // ID3, 10-byte body
    b.set([0xff, 0xfb, 0x94, 0x00], 20); // MPEG-1 Layer III, 128 kbps, 48 kHz
    expect(sniffSampleRate(b)).toBe(48000);
  });

  it('returns null for unknown data', () => {
    expect(sniffSampleRate(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeNull();
  });
});
