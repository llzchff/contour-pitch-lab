import { useEffect } from 'react';
import { player } from '../audio/playback/engine';
import { rollHandle } from '../components/roll/PianoRoll';
import { keyState } from '../roll/keyState';
import { viewport } from '../roll/viewport';
import { clearSelection, edit, redo, selectAll, undo } from '../services/editing';
import { openExport } from '../services/exporter';
import { openFilePicker } from '../services/filePicker';
import { closeModal, toggleShortcuts } from '../services/modal';
import { notify } from '../services/notify';
import { saveProject } from '../services/project';
import { exitLive, liveHandle, toggleLive, toggleMic } from '../services/liveMic';
import { cancelAnalysis } from '../services/session';
import { seekTo, setLoopPoint, toggleLoop } from '../services/transport';
import { useStudio } from '../state/store';

const TEXT_INPUTS = new Set(['text', 'search', 'number', 'email', 'url', 'tel', 'password']);

/** Focus is in a control that consumes ordinary keys (text fields, but also sliders and selects). */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Focus is where text is edited, so the browser's own text undo should win. */
function isTextEntry(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return TEXT_INPUTS.has((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.isContentEditable;
}

/**
 * Transport: Space tap play/pause · Space hold + drag pan · Home start · L loop · [ / ] loop in/out
 * View:      F fit range · + / − zoom · I inspector · O open
 * Live mic:  V open/close · in live view: Space listen/stop, F centre, + / − range, Esc leave
 * Files:     Ctrl/⌘+O open · Ctrl/⌘+S save project · Ctrl/⌘+E export · ? shortcut list
 * Dialogs:   while one is open only Esc (close) and ? (close the shortcut list) are handled here
 * Editing:   ↑/↓ nudge ±1 · Shift+↑/↓ (or PgUp/PgDn) octave ±12 · Delete/Backspace remove · M merge
 *            Ctrl/⌘+A select all · Esc deselect (or cancel analysis)
 * History:   Ctrl/⌘+Z undo · Ctrl/⌘+Shift+Z or Ctrl+Y redo
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const modal = useStudio.getState().modal;
      if (modal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeModal();
        } else if (e.key === '?' && modal.kind === 'shortcuts' && (!isTyping(e.target) || !(e.target as HTMLInputElement).value)) {
          // ? closes the list, unless it is being typed into a non-empty filter.
          e.preventDefault();
          closeModal();
        }
        return;
      }
      const st = useStudio.getState();
      const { audio, status, toggleInspector } = st;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;

      // App commands work wherever focus is (a slider, a button, a text field)…
      if (mod && !e.shiftKey && !e.altKey && (k === 's' || k === 'e' || k === 'o')) {
        e.preventDefault(); // never the browser's "Save page" / "Open file"
        if (k === 's') {
          if (!saveProject()) notify('Load a take first. There is nothing to save yet.', 'info');
        } else if (k === 'e') openExport();
        else openFilePicker();
        return;
      }
      // …and so do undo/redo, except inside text fields, where text undo belongs.
      if (mod && !isTextEntry(e.target) && (k === 'z' || (k === 'y' && e.ctrlKey))) {
        e.preventDefault();
        if (k === 'z' && !e.shiftKey) undo();
        else redo();
        return;
      }
      if (isTyping(e.target)) return;

      if (mod) {
        if (k === 'a' && st.doc && st.view === 'roll') {
          e.preventDefault();
          selectAll();
        }
        return;
      }

      // Live pitch view has its own small key set (transport and editing keys don't apply).
      if (st.view === 'live') {
        if (e.key === '?') {
          e.preventDefault();
          toggleShortcuts();
          return;
        }
        if (e.altKey || e.repeat) return;
        const r = liveHandle.renderer;
        switch (k) {
          case ' ':
            e.preventDefault();
            toggleMic();
            break;
          case 'Escape':
          case 'v':
            e.preventDefault();
            exitLive();
            break;
          case 'f':
            r?.recenter();
            break;
          case '=':
          case '+':
            r?.zoom(1 / 1.25);
            break;
          case '-':
          case '_':
            r?.zoom(1.25);
            break;
          case 'i':
            toggleInspector();
            break;
          case 'o':
            e.preventDefault();
            openFilePicker();
            break;
        }
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) {
          keyState.space = true;
          keyState.spaceUsed = false;
          rollHandle.interaction?.syncCursor();
        }
        return;
      }

      // Note editing (only with a selection, so arrows keep their default otherwise).
      if (st.selection.length) {
        const handled = (() => {
          switch (e.key) {
            case 'ArrowUp':
              return edit(e.shiftKey ? 'octaveUp' : 'up');
            case 'ArrowDown':
              return edit(e.shiftKey ? 'octaveDown' : 'down');
            case 'PageUp':
              return edit('octaveUp');
            case 'PageDown':
              return edit('octaveDown');
            case 'Delete':
            case 'Backspace':
              return edit('delete');
          }
          if (k === 'm' && !e.altKey) return edit('merge');
          return null;
        })();
        if (handled !== null) {
          e.preventDefault();
          return;
        }
      }

      if (e.key === '?') {
        e.preventDefault();
        toggleShortcuts();
        return;
      }

      if (e.altKey) return;
      switch (k) {
        case 'Home':
          if (audio) seekTo(0);
          break;
        case 'l':
          toggleLoop();
          break;
        case '[':
          setLoopPoint('start');
          break;
        case ']':
          setLoopPoint('end');
          break;
        case 'f':
          rollHandle.renderer?.fitPitch();
          break;
        case '=':
        case '+':
          viewport.zoomTime(1.6, viewport.timeToX(player.currentTime));
          break;
        case '-':
        case '_':
          viewport.zoomTime(1 / 1.6, viewport.timeToX(player.currentTime));
          break;
        case 'o':
          e.preventDefault();
          openFilePicker();
          break;
        case 'i':
          toggleInspector();
          break;
        case 'v':
          toggleLive();
          break;
        case 'p':
          st.togglePitchLine();
          break;
        case 'Escape':
          if (status === 'loading' || status === 'analyzing') cancelAnalysis();
          else clearSelection();
          break;
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== ' ') return;
      const wasHeld = keyState.space;
      keyState.space = false;
      rollHandle.interaction?.syncCursor();
      if (isTyping(e.target) || !wasHeld) return;
      e.preventDefault();
      // A tap toggles playback; a hold that was used for panning does not.
      if (!keyState.spaceUsed && useStudio.getState().audio) player.toggle();
      keyState.spaceUsed = false;
    };
    const onBlur = () => {
      keyState.space = false;
      keyState.spaceUsed = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
}
