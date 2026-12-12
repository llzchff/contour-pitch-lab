import { sniffSampleRate } from './sniff';

/**
 * Local file decoding via the Web Audio API. Nothing leaves the browser:
 * the File is read into memory and handed to `decodeAudioData`.
 */

export const ACCEPTED_EXTENSIONS = ['wav', 'mp3', 'flac', 'm4a'] as const;
export const ACCEPT_ATTRIBUTE = '.wav,.mp3,.flac,.m4a,audio/wav,audio/x-wav,audio/mpeg,audio/flac,audio/x-flac,audio/mp4,audio/x-m4a';

let sharedContext: AudioContext | null = null;

/** One AudioContext for decoding and playback, created lazily (after a user gesture). */
export function getAudioContext(): AudioContext {
  if (!sharedContext) sharedContext = new AudioContext({ latencyHint: 'interactive' });
  return sharedContext;
}

/**
 * Lets the audio thread sleep while nothing can sound (no take loaded).
 * Playback and the preview keyboard resume it on demand.
 */
export function suspendAudioContext(): void {
  if (sharedContext?.state === 'running') void sharedContext.suspend();
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function isAcceptedFile(file: File): boolean {
  return (ACCEPTED_EXTENSIONS as readonly string[]).includes(fileExtension(file.name)) || file.type.startsWith('audio/');
}

export class DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecodeError';
  }
}

export interface DecodedFile {
  buffer: AudioBuffer;
  /** The file's own sample rate from its header (null if unknown). */
  nativeSampleRate: number | null;
}

export async function decodeAudioFile(file: File): Promise<DecodedFile> {
  if (!isAcceptedFile(file)) {
    throw new DecodeError(`“${file.name}” isn't an audio file. Use WAV, MP3, FLAC or M4A.`);
  }
  const bytes = await file.arrayBuffer();
  // Sniff before decoding: decodeAudioData detaches the ArrayBuffer.
  const nativeSampleRate = sniffSampleRate(new Uint8Array(bytes));
  try {
    const buffer = await getAudioContext().decodeAudioData(bytes);
    if (buffer.length === 0) throw new Error('empty');
    return { buffer, nativeSampleRate };
  } catch {
    const ext = fileExtension(file.name);
    const hint =
      ext === 'm4a'
        ? ' Some .m4a files use Apple Lossless (ALAC), which not every browser can decode. Try exporting as WAV or FLAC.'
        : ' The file may be damaged, or this browser lacks the codec. Try WAV or FLAC.';
    throw new DecodeError(`Couldn't decode “${file.name}”.${hint}`);
  }
}

const COPY_CHUNK = 1 << 19; // ≈ 1 ms per chunk

function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise((r) => setTimeout(r, 0));
}

/**
 * Copies of each channel, ready to transfer to the worker (the AudioBuffer's
 * own storage must stay put for playback). Copied in ~1 ms slices with yields
 * in between so a multi-minute stereo file never blocks a frame.
 */
export async function copyChannels(buffer: AudioBuffer): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  const n = buffer.length;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const dest = new Float32Array(n);
    for (let off = 0; off < n; off += COPY_CHUNK) {
      buffer.copyFromChannel(dest.subarray(off, Math.min(n, off + COPY_CHUNK)), c, off);
      await yieldToMain();
    }
    out.push(dest);
  }
  return out;
}
