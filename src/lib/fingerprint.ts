/**
 * Cheap identity check for an audio file: a 53-bit hash (cyrb53) of its first
 * and last 256 KB plus its byte size. It reads at most 512 KB, so it is
 * instant even for long takes. It is not cryptographic. A saved project only
 * uses it to recognise "the same file" when it is opened again.
 */

const EDGE = 256 * 1024;

export function cyrb53(bytes: Uint8Array, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

export async function fingerprintFile(file: Blob): Promise<string> {
  const size = file.size;
  const head = new Uint8Array(await file.slice(0, Math.min(size, EDGE)).arrayBuffer());
  const tail = size > EDGE ? new Uint8Array(await file.slice(Math.max(EDGE, size - EDGE), size).arrayBuffer()) : new Uint8Array(0);
  const all = new Uint8Array(head.length + tail.length);
  all.set(head, 0);
  all.set(tail, head.length);
  return `${cyrb53(all)}-${size.toString(16)}`;
}
