/**
 * Reads the *native* sample rate from a file header. `decodeAudioData`
 * resamples to the AudioContext rate, so `AudioBuffer.sampleRate` reports the
 * device rate (e.g. 44.1 kHz) rather than the file's own (e.g. 48 kHz).
 * Returns null when the container isn't recognised.
 */
export function sniffSampleRate(bytes: Uint8Array): number | null {
  return wav(bytes) ?? flac(bytes) ?? mp4(bytes) ?? mp3(bytes);
}

const ascii = (b: Uint8Array, o: number, s: string) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));
const valid = (sr: number) => (sr >= 4000 && sr <= 384000 ? sr : null);

function wav(b: Uint8Array): number | null {
  if (b.length < 12 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WAVE')) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 12;
  while (o + 8 <= b.length) {
    const size = v.getUint32(o + 4, true);
    if (ascii(b, o, 'fmt ') && o + 16 <= b.length) return valid(v.getUint32(o + 12, true));
    o += 8 + size + (size & 1);
  }
  return null;
}

function flac(b: Uint8Array): number | null {
  // "fLaC" + 4-byte block header + STREAMINFO (sample rate = 20 bits at byte 18).
  if (b.length < 22 || !ascii(b, 0, 'fLaC')) return null;
  return valid((b[18] << 12) | (b[19] << 4) | (b[20] >> 4));
}

function mp4(b: Uint8Array): number | null {
  if (b.length < 12 || !ascii(b, 4, 'ftyp')) return null;
  // Audio track timescale in the media header ('mdhd') equals its sample rate.
  // The 'moov' box sits at the very start or the very end, so scan only those.
  const WINDOW = 1 << 20;
  const ranges: [number, number][] =
    b.length <= 2 * WINDOW ? [[4, b.length]] : [[4, WINDOW], [b.length - WINDOW, b.length]];
  for (const [from, to] of ranges) {
    const hit = findMdhd(b, from, to);
    if (hit !== null) return hit;
  }
  return null;
}

function findMdhd(b: Uint8Array, from: number, to: number): number | null {
  for (let i = from; i + 24 < to; i++) {
    if (b[i] === 0x6d && ascii(b, i, 'mdhd')) {
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const version = b[i + 4];
      const tsOffset = i + 4 + 4 + (version === 1 ? 16 : 8);
      if (tsOffset + 4 <= b.length) return valid(v.getUint32(tsOffset));
    }
  }
  return null;
}

const MP3_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG-1
  2: [22050, 24000, 16000], // MPEG-2
  0: [11025, 12000, 8000], // MPEG-2.5
};

function mp3(b: Uint8Array): number | null {
  let o = 0;
  if (ascii(b, 0, 'ID3') && b.length > 10) {
    o = 10 + ((b[6] & 0x7f) << 21) + ((b[7] & 0x7f) << 14) + ((b[8] & 0x7f) << 7) + (b[9] & 0x7f);
  }
  const end = Math.min(b.length - 4, o + 65536);
  for (let i = o; i < end; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[i + 1] >> 3) & 3;
    const layer = (b[i + 1] >> 1) & 3;
    const rateIdx = (b[i + 2] >> 2) & 3;
    const bitrateIdx = b[i + 2] >> 4;
    if (version === 1 || layer === 0 || rateIdx === 3 || bitrateIdx === 15 || bitrateIdx === 0) continue;
    return MP3_RATES[version]?.[rateIdx] ?? null;
  }
  return null;
}
