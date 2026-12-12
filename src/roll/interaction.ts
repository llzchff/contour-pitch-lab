import { normalizeLoop, type LoopRegion } from '../audio/playback/loopMath';
import { previewSynth } from '../audio/previewSynth';
import { formatCents, midiToHz, midiToNoteName } from '../dsp/pitch';
import { frameIndexAt } from '../dsp/pitchTrack';
import { formatClock } from '../lib/format';
import type { NoteBlock } from '../types/audio';
import { KEYBOARD_WIDTH, keyAt, noteAt, visibleNoteRange } from './geometry';
import { keyState } from './keyState';
import type { RollRenderer } from './renderer';
import type { ViewportController } from './viewport';

export interface InteractionCallbacks {
  seek(time: number): void;
  commitLoop(region: LoopRegion | null, created: boolean): void;
  /** The user scrolled the view by hand (breaks follow mode). */
  userScrolled(): void;
  duration(): number;
  select(ids: string[], mode: 'replace' | 'add' | 'toggle'): void;
  selection(): readonly string[];
  setCeiling(midi: number): void;
}

interface Elements {
  plot: HTMLElement;
  ruler: HTMLElement;
  keyboard: HTMLElement;
  tooltip: HTMLElement;
  /** Dot on the contour at the hovered time. */
  hoverDot: HTMLElement;
  corner: HTMLElement;
  marquee: HTMLElement;
  ceilingHandle: HTMLElement;
}

/** Pointer within this many px of the ceiling line grabs it. */
const CEILING_GRAB_PX = 5;

const EDGE_PX = 6;
const SNAP_PX = 7;
const CLICK_SLOP = 4;

/** Normalised wheel delta in pixels. */
function wheelDelta(e: WheelEvent, pageH: number): [number, number] {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1;
  return [e.deltaX * k, e.deltaY * k];
}

/**
 * Pointer/wheel behaviour for the roll:
 *  plot     wheel = time zoom at cursor · Ctrl/Alt+wheel = pitch zoom · Shift+wheel = scroll
 *           middle-drag or Space+drag = pan · Alt+click a note = audition
 *           click note = select (Shift/Ctrl/⌘ toggles) · drag on empty space = marquee select
 *           click empty space = deselect + seek · double-click note = seek to its start
 *           drag the ceiling line / its label = move the vocal ceiling (snaps to semitones)
 *  ruler    drag = new loop (snaps to note edges; Alt = no snap) · drag edges/body = edit
 *           click = seek · double-click loop = clear
 *  keyboard press/drag = preview tones (glissando) · wheel = scroll pitch
 */
export class RollInteraction {
  private cleanup: (() => void)[] = [];
  private pan: { id: number; x: number; y: number } | null = null;
  private click: { id: number; x: number; y: number; note: NoteBlock | null; additive: boolean } | null = null;
  private marquee: { id: number; x0: number; y0: number; base: string[]; active: boolean } | null = null;
  private ceilingDrag: number | null = null;
  private rulerDrag: {
    id: number;
    mode: 'create' | 'start' | 'end' | 'move';
    x0: number;
    anchor: number;
    orig: LoopRegion | null;
    moved: boolean;
  } | null = null;
  private keyDown: { id: number; midi: number } | null = null;

  constructor(
    private readonly el: Elements,
    private readonly r: RollRenderer,
    private readonly vp: ViewportController,
    private readonly cb: InteractionCallbacks,
  ) {
    const slot = (name: string) => el.tooltip.querySelector<HTMLElement>(`[data-slot="${name}"]`)!;
    this.tip = { time: slot('time'), tag: slot('tag'), note: slot('note'), cents: slot('cents'), hz: slot('hz'), sung: slot('sung'), block: slot('block') };
  }

  private readonly tip: Record<'time' | 'tag' | 'note' | 'cents' | 'hz' | 'sung' | 'block', HTMLElement>;

  attach(): void {
    // Keep the readout true when the view scrolls or the notes change under a still pointer.
    this.r.onViewOrDataChange = () => {
      const h = this.r.hover;
      if (h && !this.pan && !this.marquee?.active && !this.rulerDrag) this.updateHover(h.x, h.y);
    };
    this.cleanup.push(() => (this.r.onViewOrDataChange = null));

    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    const { plot, ruler, keyboard } = this.el;

    on(plot, 'wheel', (e) => this.onWheel(e, plot), { passive: false });
    on(ruler, 'wheel', (e) => this.onWheel(e, ruler), { passive: false });
    on(plot, 'pointerdown', (e) => this.plotDown(e));
    on(plot, 'pointermove', (e) => this.plotMove(e));
    on(plot, 'pointerup', (e) => this.plotUp(e));
    on(plot, 'pointercancel', () => this.endPan());
    on(plot, 'pointerleave', () => this.clearHover());
    on(plot, 'auxclick', (e) => e.button === 1 && e.preventDefault());
    on(plot, 'mousedown', (e) => e.button === 1 && e.preventDefault()); // no autoscroll
    on(plot, 'dblclick', (e) => this.plotDouble(e));
    on(this.el.ceilingHandle, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.startCeilingDrag(e);
    });

    on(ruler, 'pointerdown', (e) => this.rulerDown(e));
    on(ruler, 'pointermove', (e) => this.rulerMove(e));
    on(ruler, 'pointerup', (e) => this.rulerUp(e));
    on(ruler, 'pointercancel', () => this.rulerCancel());
    on(ruler, 'dblclick', (e) => this.rulerDouble(e));
    on(ruler, 'pointerleave', () => this.clearHover());

    on(keyboard, 'pointerdown', (e) => this.keysDown(e));
    on(keyboard, 'pointermove', (e) => this.keysMove(e));
    on(keyboard, 'pointerup', () => this.keysUp());
    on(keyboard, 'pointercancel', () => this.keysUp());
    on(keyboard, 'lostpointercapture', () => this.keysUp());
    on(keyboard, 'pointerleave', () => {
      if (!this.keyDown) this.r.hoverKey = null;
    });
    on(keyboard, 'wheel', (e) => this.keysWheel(e), { passive: false });
  }

  detach(): void {
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    previewSynth.allOff();
  }

  /** Update cursor feedback when Space is pressed/released. */
  syncCursor(): void {
    if (!this.pan) this.el.plot.style.cursor = keyState.space ? 'grab' : 'crosshair';
  }

  // ── wheel ──────────────────────────────────────────────────────────────────

  private onWheel(e: WheelEvent, target: HTMLElement): void {
    e.preventDefault();
    const rect = target.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - (this.el.plot.getBoundingClientRect().top);
    const [dx, dy] = wheelDelta(e, this.vp.height);
    if (e.ctrlKey || e.altKey || e.metaKey) {
      this.vp.zoomPitch(Math.exp(-dy * 0.0022), Math.max(0, y));
      return;
    }
    if (e.shiftKey) {
      this.vp.scrollBy((dy || dx) / this.vp.pxPerSecond);
      this.cb.userScrolled();
      return;
    }
    if (Math.abs(dx) > Math.abs(dy)) {
      this.vp.scrollBy(dx / this.vp.pxPerSecond);
      this.cb.userScrolled();
      return;
    }
    this.vp.zoomTime(Math.exp(-dy * 0.0018), x);
  }

  // ── plot ───────────────────────────────────────────────────────────────────

  private local(e: PointerEvent | MouseEvent, el: HTMLElement): [number, number] {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** Events that start on overlay UI (e.g. the selection toolbar) aren't canvas gestures. */
  private onOverlayUi(e: Event): boolean {
    return !!(e.target as HTMLElement | null)?.closest?.('[data-roll-ui]');
  }

  private plotDown(e: PointerEvent): void {
    if (this.onOverlayUi(e)) return;
    const [x, y] = this.local(e, this.el.plot);
    if (e.button === 1 || (e.button === 0 && keyState.space)) {
      e.preventDefault();
      this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (keyState.space) keyState.spaceUsed = true;
      this.el.plot.setPointerCapture(e.pointerId);
      this.el.plot.style.cursor = 'grabbing';
      this.cb.userScrolled();
      return;
    }
    if (e.button !== 0) return;
    if (this.nearCeiling(y)) {
      this.startCeilingDrag(e);
      return;
    }
    const note = this.noteUnder(x, y);
    if (e.altKey && note) {
      previewSynth.blip(note.midiNote);
      return;
    }
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    this.el.plot.setPointerCapture(e.pointerId);
    if (note) {
      // Select immediately so a click feels instant; a plain click on an
      // already-selected note collapses the selection on release.
      if (additive) this.cb.select([note.id], 'toggle');
      else if (!this.cb.selection().includes(note.id)) this.cb.select([note.id], 'replace');
      this.click = { id: e.pointerId, x, y, note, additive };
      return;
    }
    this.click = { id: e.pointerId, x, y, note: null, additive };
    this.marquee = { id: e.pointerId, x0: x, y0: y, base: additive ? [...this.cb.selection()] : [], active: false };
  }

  private plotMove(e: PointerEvent): void {
    if (this.pan && e.pointerId === this.pan.id) {
      this.vp.panPixels(e.clientX - this.pan.x, e.clientY - this.pan.y);
      this.pan.x = e.clientX;
      this.pan.y = e.clientY;
      return;
    }
    const [x, y] = this.local(e, this.el.plot);
    if (this.ceilingDrag === e.pointerId) {
      this.dragCeilingTo(y);
      return;
    }
    if (!this.click && !this.marquee && this.onOverlayUi(e)) {
      this.clearHover();
      this.el.plot.style.cursor = 'default';
      return;
    }
    const m = this.marquee;
    if (m && m.id === e.pointerId) {
      if (!m.active && Math.hypot(x - m.x0, y - m.y0) < CLICK_SLOP) return;
      m.active = true;
      this.updateMarquee(m, x, y);
      return;
    }
    if (!this.click) {
      this.updateHover(x, y);
      const overNote = !!this.r.hover?.note;
      this.el.plot.style.cursor = keyState.space ? 'grab' : this.nearCeiling(y) ? 'ns-resize' : overNote ? 'pointer' : 'crosshair';
    }
  }

  private plotUp(e: PointerEvent): void {
    if (this.pan && e.pointerId === this.pan.id) {
      this.endPan();
      return;
    }
    if (this.ceilingDrag === e.pointerId) {
      this.ceilingDrag = null;
      this.el.plot.style.cursor = 'ns-resize';
      return;
    }
    const m = this.marquee;
    this.marquee = null;
    this.el.marquee.style.display = 'none';
    const c = this.click;
    this.click = null;
    if (!c || c.id !== e.pointerId) return;
    if (m?.active) return;
    const [x, y] = this.local(e, this.el.plot);
    const moved = Math.hypot(x - c.x, y - c.y) >= CLICK_SLOP;
    if (moved) return;
    if (c.note) {
      if (!c.additive) this.cb.select([c.note.id], 'replace');
      return;
    }
    if (!c.additive) {
      this.cb.select([], 'replace');
      this.cb.seek(this.vp.xToTime(x));
    }
  }

  private plotDouble(e: MouseEvent): void {
    if (this.onOverlayUi(e)) return;
    const [x, y] = this.local(e, this.el.plot);
    const note = this.noteUnder(x, y);
    if (note) this.cb.seek(note.startTime);
  }

  // ── marquee ────────────────────────────────────────────────────────────────

  private updateMarquee(m: NonNullable<RollInteraction['marquee']>, x: number, y: number): void {
    const x0 = Math.min(m.x0, x);
    const x1 = Math.max(m.x0, x);
    const y0 = Math.min(m.y0, y);
    const y1 = Math.max(m.y0, y);
    const box = this.el.marquee;
    box.style.display = 'block';
    box.style.transform = `translate(${x0}px, ${y0}px)`;
    box.style.width = `${x1 - x0}px`;
    box.style.height = `${y1 - y0}px`;

    const notes = this.r.dataSnapshot.model?.notes ?? [];
    const tA = this.vp.xToTime(x0);
    const tB = this.vp.xToTime(x1);
    const mTop = this.vp.yToMidi(y0);
    const mBot = this.vp.yToMidi(y1);
    const [a, b] = visibleNoteRange(notes, tA, tB);
    const hits: string[] = [];
    for (let i = a; i < b; i++) {
      const n = notes[i];
      if (n.endTime < tA || n.startTime > tB) continue;
      // A block occupies [note − 0.5, note + 0.5]; any vertical overlap counts.
      if (n.midiNote + 0.5 < mBot || n.midiNote - 0.5 > mTop) continue;
      hits.push(n.id);
    }
    this.cb.select([...m.base, ...hits], 'replace');
  }

  // ── vocal ceiling ──────────────────────────────────────────────────────────

  private nearCeiling(y: number): boolean {
    if (!this.r.dataSnapshot.model) return false;
    return Math.abs(y - this.vp.midiToY(this.r.dataSnapshot.ceiling + 0.5)) <= CEILING_GRAB_PX;
  }

  private startCeilingDrag(e: PointerEvent): void {
    e.preventDefault();
    this.ceilingDrag = e.pointerId;
    this.el.plot.setPointerCapture(e.pointerId);
    this.el.plot.style.cursor = 'ns-resize';
    this.clearHover();
  }

  /** The line sits on the boundary above the ceiling note; snap to the nearest boundary. */
  private dragCeilingTo(y: number): void {
    const boundary = Math.round(this.vp.yToMidi(y) - 0.5);
    this.cb.setCeiling(boundary);
  }

  private endPan(): void {
    this.pan = null;
    this.syncCursor();
  }

  private noteUnder(x: number, y: number): NoteBlock | null {
    const notes = this.r.dataSnapshot.model?.notes;
    if (!notes) return null;
    return noteAt(notes, this.vp.xToTime(x), this.vp.yToMidi(y));
  }

  private updateHover(x: number, y: number): void {
    const vp = this.vp;
    const time = Math.max(0, vp.xToTime(x));
    const cursorMidi = vp.yToMidi(y);
    const note = this.noteUnder(x, y);
    this.r.hover = { x, y, time, midi: cursorMidi, note };
    this.r.hoverKey = Math.round(cursorMidi);

    const md = this.r.dataSnapshot.model;
    const { tooltip, corner, hoverDot } = this.el;
    corner.textContent = `${midiToNoteName(cursorMidi)} ${formatCents((cursorMidi - Math.round(cursorMidi)) * 100)}`;
    if (!md || time > this.cb.duration()) {
      tooltip.style.opacity = '0';
      hoverDot.style.display = 'none';
      return;
    }

    // Sung pitch at the cursor's time (the contour), or the cursor's own pitch where nothing is sung.
    const i = frameIndexAt(md.track, time);
    const m = md.midi[i];
    const voiced = Number.isFinite(m) && Math.abs(md.track.time[i] - time) <= md.track.hopSeconds * 1.5;
    const pitch = voiced ? m : cursorMidi;
    const cents = (pitch - Math.round(pitch)) * 100;
    const t = md.transpose;
    const T = this.tip;
    T.time.textContent = formatClock(time);
    T.tag.textContent = voiced ? (t ? `view ${t > 0 ? '+' : '−'}${Math.abs(t)} st` : 'sung') : 'cursor · unvoiced';
    T.note.textContent = midiToNoteName(pitch);
    T.note.style.color = voiced ? '' : 'var(--color-ink-2)';
    T.cents.textContent = formatCents(cents);
    const ac = Math.abs(cents);
    T.cents.style.color = !voiced ? 'var(--color-ink-3)' : ac <= 10 ? '#34D399' : ac <= 25 ? 'var(--color-note)' : 'var(--color-alert)';
    T.hz.textContent = `${midiToHz(pitch).toFixed(1)} Hz`;

    if (voiced && t) {
      const sung = m - t;
      T.sung.textContent = `sung ${midiToNoteName(sung)} ${formatCents((sung - Math.round(sung)) * 100)} · ${midiToHz(sung).toFixed(1)} Hz`;
      T.sung.style.display = '';
    } else T.sung.style.display = 'none';

    const block = note ?? this.noteAtTime(md.notes, time);
    if (block) {
      const dur = block.endTime - block.startTime;
      const above = block.midiNote > this.r.dataSnapshot.ceiling;
      T.block.textContent = `note ${block.noteName} ${formatCents(block.avgCentsOffset)} avg · ${formatClock(block.startTime)}–${formatClock(block.endTime)} · ${dur < 1 ? `${Math.round(dur * 1000)} ms` : `${dur.toFixed(2)} s`}${above ? ' · above ceiling' : ''}`;
      T.block.style.color = above ? 'var(--color-alert)' : '';
      T.block.style.display = '';
    } else T.block.style.display = 'none';

    if (voiced) {
      hoverDot.style.display = 'block';
      hoverDot.style.transform = `translate(${Math.round(vp.timeToX(md.track.time[i]))}px, ${Math.round(vp.midiToY(m))}px)`;
    } else hoverDot.style.display = 'none';

    tooltip.style.opacity = '1';
    const w = tooltip.offsetWidth;
    const h = tooltip.offsetHeight;
    let tx = x + 16;
    if (tx + w > vp.width - 4) tx = x - 16 - w;
    let ty = y - h - 14;
    if (ty < 4) ty = y + 20;
    tooltip.style.transform = `translate(${Math.round(Math.max(4, tx))}px, ${Math.round(Math.min(vp.height - h - 4, ty))}px)`;
  }

  /** The note sounding at `time`, if any. */
  private noteAtTime(notes: NoteBlock[], time: number): NoteBlock | null {
    const [a, b] = visibleNoteRange(notes, time, time);
    for (let k = a; k < b; k++) if (notes[k].startTime <= time && time <= notes[k].endTime) return notes[k];
    return null;
  }

  private clearHover(): void {
    if (this.pan || this.rulerDrag || this.marquee?.active) return;
    this.r.hover = null;
    this.r.hoverKey = null;
    this.el.tooltip.style.opacity = '0';
    this.el.hoverDot.style.display = 'none';
    this.el.corner.textContent = '';
  }

  // ── ruler: loop region ────────────────────────────────────────────────────

  private loopHit(x: number): 'start' | 'end' | 'move' | null {
    const loop = this.r.dataSnapshot.loop;
    if (!loop) return null;
    const xa = this.vp.timeToX(loop.start);
    const xb = this.vp.timeToX(loop.end);
    if (Math.abs(x - xa) <= EDGE_PX) return 'start';
    if (Math.abs(x - xb) <= EDGE_PX) return 'end';
    if (x > xa && x < xb) return 'move';
    return null;
  }

  /** Snap a time to the nearest note edge within SNAP_PX. */
  private snapTime(t: number, enabled: boolean): number {
    const notes = this.r.dataSnapshot.model?.notes;
    if (!enabled || !notes?.length) return t;
    const tol = SNAP_PX / this.vp.pxPerSecond;
    const [a, b] = visibleNoteRange(notes, t - tol, t + tol);
    let best = t;
    let bestD = tol;
    for (let i = Math.max(0, a - 1); i < Math.min(notes.length, b + 1); i++) {
      for (const edge of [notes[i].startTime, notes[i].endTime]) {
        const d = Math.abs(edge - t);
        if (d < bestD) {
          bestD = d;
          best = edge;
        }
      }
    }
    return best;
  }

  private rulerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const [x] = this.local(e, this.el.ruler);
    const hit = this.loopHit(x);
    this.rulerDrag = {
      id: e.pointerId,
      mode: hit ?? 'create',
      x0: x,
      anchor: this.vp.xToTime(x),
      orig: this.r.dataSnapshot.loop,
      moved: false,
    };
    this.el.ruler.setPointerCapture(e.pointerId);
  }

  private rulerMove(e: PointerEvent): void {
    const [x] = this.local(e, this.el.ruler);
    const d = this.rulerDrag;
    if (!d || e.pointerId !== d.id) {
      const hit = this.loopHit(x);
      this.el.ruler.style.cursor = hit === 'move' ? 'grab' : hit ? 'ew-resize' : 'text';
      this.r.hover = { x, y: -1, time: this.vp.xToTime(x), midi: -100, note: null };
      return;
    }
    if (!d.moved && Math.abs(x - d.x0) < 3) return;
    d.moved = true;
    const snap = !e.altKey;
    const dur = this.cb.duration();
    const t = Math.min(dur, Math.max(0, this.vp.xToTime(x)));
    let region: LoopRegion | null = null;
    if (d.mode === 'create') {
      region = normalizeLoop(this.snapTime(d.anchor, snap), this.snapTime(t, snap), dur);
    } else if (d.orig && d.mode === 'start') {
      region = normalizeLoop(this.snapTime(t, snap), d.orig.end, dur);
    } else if (d.orig && d.mode === 'end') {
      region = normalizeLoop(d.orig.start, this.snapTime(t, snap), dur);
    } else if (d.orig && d.mode === 'move') {
      const len = d.orig.end - d.orig.start;
      let s = d.orig.start + (t - d.anchor);
      s = Math.min(dur - len, Math.max(0, s));
      const snapped = this.snapTime(s, snap);
      region = { start: snapped, end: snapped + len };
      this.el.ruler.style.cursor = 'grabbing';
    }
    this.r.draftLoop = region;
  }

  private rulerUp(e: PointerEvent): void {
    const d = this.rulerDrag;
    if (!d || e.pointerId !== d.id) return;
    this.rulerDrag = null;
    if (!d.moved) {
      this.cb.seek(this.vp.xToTime(d.x0));
      return;
    }
    const region = this.r.draftLoop;
    this.r.draftLoop = null;
    if (region) this.cb.commitLoop(region, d.mode === 'create');
  }

  private rulerCancel(): void {
    this.rulerDrag = null;
    this.r.draftLoop = null;
  }

  private rulerDouble(e: MouseEvent): void {
    const [x] = this.local(e, this.el.ruler);
    if (this.loopHit(x)) this.cb.commitLoop(null, false);
  }

  // ── keyboard: preview synth ───────────────────────────────────────────────

  private keyFromEvent(e: PointerEvent): number {
    const [x, y] = this.local(e, this.el.keyboard);
    return keyAt(this.vp.yToMidi(y), x / KEYBOARD_WIDTH);
  }

  private keysDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const midi = this.keyFromEvent(e);
    this.keyDown = { id: e.pointerId, midi };
    this.el.keyboard.setPointerCapture(e.pointerId);
    previewSynth.noteOn(midi);
  }

  private keysMove(e: PointerEvent): void {
    const midi = this.keyFromEvent(e);
    this.r.hoverKey = midi;
    const d = this.keyDown;
    if (!d || d.id !== e.pointerId || d.midi === midi) return;
    previewSynth.noteOff(d.midi);
    previewSynth.noteOn(midi);
    d.midi = midi;
  }

  private keysUp(): void {
    if (!this.keyDown) return;
    previewSynth.noteOff(this.keyDown.midi);
    this.keyDown = null;
  }

  private keysWheel(e: WheelEvent): void {
    e.preventDefault();
    const [, dy] = wheelDelta(e, this.vp.height);
    const [, y] = this.local(e, this.el.keyboard);
    if (e.ctrlKey || e.altKey || e.metaKey) this.vp.zoomPitch(Math.exp(-dy * 0.0022), y);
    else this.vp.scrollBy(0, -dy / this.vp.pxPerSemitone);
  }
}
