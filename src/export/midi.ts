/**
 * Zero-dependency Standard MIDI File writer, format 0 (a single track).
 *
 * Layout of the bytes it produces:
 *   MThd  len=6  format=0  ntrks=1  division=PPQ
 *   MTrk  len    <delta-time, event>* … FF 2F 00
 *
 * Every channel message carries its own status byte (no running status), so
 * the file is easy to inspect and every reader accepts it. Times are given in
 * seconds and converted to ticks at a fixed tempo; events that share a tick
 * are ordered meta → setup → note-off → pitch bend → note-on, so a note that
 * ends exactly where the next one starts never cuts the new note off.
 */

export interface MidiNote {
  /** Seconds. */
  start: number;
  end: number;
  /** 0–127. */
  midi: number;
  /** 1–127. */
  velocity: number;
}

export interface MidiPitchBend {
  /** Seconds. */
  time: number;
  /** −8192…8191 (0 = centre). */
  value: number;
}

export interface MidiFileSpec {
  notes: MidiNote[];
  /** Ticks per quarter note. Default 480. */
  ppq?: number;
  /** Default 120. */
  bpm?: number;
  /** Default [4, 4]. */
  timeSignature?: [number, number];
  /** Sharps (+) or flats (−), −7…7, and mode. */
  keySignature?: { sharps: number; minor: boolean } | null;
  trackName?: string;
  /** Free-text meta events written at time 0. */
  text?: string[];
  markers?: { time: number; text: string }[];
  /** 0–15. Default 0. */
  channel?: number;
  /** General MIDI program 0–127, or null for none. */
  program?: number | null;
  bends?: MidiPitchBend[];
  /** Pitch-bend range in semitones, sent as RPN 0 when bends are present. Default 2. */
  bendRange?: number;
}

/** Event order within one tick. */
const Order = { Meta: 0, Setup: 1, NoteOff: 2, Bend: 3, NoteOn: 4 } as const;
type Order = (typeof Order)[keyof typeof Order];

interface Ev {
  tick: number;
  order: Order;
  seq: number;
  bytes: number[];
}

/** MIDI variable-length quantity (7 bits per byte, MSB = continuation). */
export function encodeVlq(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new RangeError(`VLQ out of range: ${value}`);
  const out = [value & 0x7f];
  let v = value >>> 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return out;
}

const utf8 = new TextEncoder();

function metaText(type: number, text: string): number[] {
  const body = Array.from(utf8.encode(text.replace(/[\u0000-\u001f]/g, ' ')));
  return [0xff, type, ...encodeVlq(body.length), ...body];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Major/minor key → key-signature sharps (relative major for minor keys). */
export function keySignatureSharps(tonicPc: number, minor: boolean): number {
  const majorPc = (((minor ? tonicPc + 3 : tonicPc) % 12) + 12) % 12;
  // Circle of fifths, preferring the spelling with fewer accidentals (F♯ over G♭).
  const table: Record<number, number> = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };
  return table[majorPc];
}

export function encodeMidi(spec: MidiFileSpec): Uint8Array {
  const ppq = clamp(Math.round(spec.ppq ?? 480), 24, 0x7fff);
  const bpm = clamp(spec.bpm ?? 120, 10, 400);
  const ch = clamp(Math.round(spec.channel ?? 0), 0, 15);
  const ticksPerSecond = (ppq * bpm) / 60;
  const toTick = (s: number) => Math.max(0, Math.round(s * ticksPerSecond));

  const events: Ev[] = [];
  let seq = 0;
  const push = (tick: number, order: Order, bytes: number[]) => events.push({ tick, order, seq: seq++, bytes });

  // ── header meta ──
  if (spec.trackName) push(0, Order.Meta, metaText(0x03, spec.trackName));
  for (const t of spec.text ?? []) push(0, Order.Meta, metaText(0x01, t));
  const usPerQuarter = Math.round(60_000_000 / bpm);
  push(0, Order.Meta, [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff]);
  const [num, den] = spec.timeSignature ?? [4, 4];
  const denPow = Math.max(0, Math.round(Math.log2(den)));
  push(0, Order.Meta, [0xff, 0x58, 0x04, clamp(num, 1, 32), denPow, 24, 8]);
  if (spec.keySignature) {
    const sf = clamp(Math.round(spec.keySignature.sharps), -7, 7);
    push(0, Order.Meta, [0xff, 0x59, 0x02, sf & 0xff, spec.keySignature.minor ? 1 : 0]);
  }
  for (const m of spec.markers ?? []) push(toTick(m.time), Order.Meta, metaText(0x06, m.text));

  // ── setup ──
  if (spec.program != null) push(0, Order.Setup, [0xc0 | ch, clamp(Math.round(spec.program), 0, 127)]);
  const bends = spec.bends ?? [];
  if (bends.length) {
    const range = clamp(Math.round(spec.bendRange ?? 2), 1, 24);
    // RPN 0 (pitch-bend sensitivity) = range semitones, 0 cents; then RPN null.
    for (const [cc, v] of [[0x65, 0], [0x64, 0], [0x06, range], [0x26, 0], [0x65, 0x7f], [0x64, 0x7f]]) {
      push(0, Order.Setup, [0xb0 | ch, cc, v]);
    }
  }

  // ── notes: clean, non-overlapping per pitch, at least one tick long ──
  const notes = spec.notes
    .filter((n) => Number.isFinite(n.start) && Number.isFinite(n.end) && n.end > n.start)
    .map((n) => ({ a: toTick(n.start), b: toTick(n.end), midi: clamp(Math.round(n.midi), 0, 127), vel: clamp(Math.round(n.velocity), 1, 127) }))
    .sort((p, q) => p.a - q.a || p.midi - q.midi);
  const lastByPitch = new Map<number, { a: number; b: number }>();
  const kept: typeof notes = [];
  for (const n of notes) {
    const prev = lastByPitch.get(n.midi);
    if (prev && prev.b > n.a) prev.b = Math.max(prev.a + 1, n.a); // trim an overlapping repeat of the same key
    if (n.b <= n.a) n.b = n.a + 1;
    lastByPitch.set(n.midi, n);
    kept.push(n);
  }
  let lastTick = 0;
  for (const n of kept) {
    push(n.a, Order.NoteOn, [0x90 | ch, n.midi, n.vel]);
    push(n.b, Order.NoteOff, [0x80 | ch, n.midi, 0x40]);
    lastTick = Math.max(lastTick, n.b);
  }
  for (const b of bends) {
    if (!Number.isFinite(b.time)) continue;
    const v = clamp(Math.round(b.value), -8192, 8191) + 8192;
    const t = toTick(b.time);
    push(t, Order.Bend, [0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f]);
    lastTick = Math.max(lastTick, t);
  }
  for (const e of events) lastTick = Math.max(lastTick, e.tick);

  events.sort((p, q) => p.tick - q.tick || p.order - q.order || p.seq - q.seq);

  // ── serialise ──
  const track: number[] = [];
  let prevTick = 0;
  for (const e of events) {
    track.push(...encodeVlq(e.tick - prevTick), ...e.bytes);
    prevTick = e.tick;
  }
  track.push(...encodeVlq(lastTick - prevTick), 0xff, 0x2f, 0x00);

  const out = new Uint8Array(14 + 8 + track.length);
  const dv = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0); // "MThd"
  dv.setUint32(4, 6);
  dv.setUint16(8, 0); // format 0
  dv.setUint16(10, 1); // one track
  dv.setUint16(12, ppq);
  out.set([0x4d, 0x54, 0x72, 0x6b], 14); // "MTrk"
  dv.setUint32(18, track.length);
  out.set(track, 22);
  return out;
}
