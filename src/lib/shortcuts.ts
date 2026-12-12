/**
 * The keyboard and mouse reference shown by the `?` overlay. The key handling
 * itself lives in hooks/useGlobalShortcuts and roll/interaction; keep this
 * list in step with them.
 */

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Platform modifier label. */
export const MOD = IS_MAC ? '⌘' : 'Ctrl';
export const ALT = IS_MAC ? '⌥' : 'Alt';

export interface ShortcutItem {
  /** Alternatives; each is a chord of key labels, e.g. [['Shift', '↑'], ['PgUp']]. */
  keys: string[][];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Playback & loop',
    items: [
      { keys: [['Space']], label: 'Play / pause' },
      { keys: [['Home']], label: 'Return to start' },
      { keys: [['L']], label: 'Toggle A–B loop' },
      { keys: [['[']], label: 'Set loop start (A) at playhead' },
      { keys: [[']']], label: 'Set loop end (B) at playhead' },
      { keys: [['Drag ruler']], label: 'Draw a loop (snaps to notes, hold Alt to free)' },
      { keys: [[ALT, 'Click note']], label: 'Hear a note' },
    ],
  },
  {
    title: 'Select & edit notes',
    items: [
      { keys: [['Click']], label: 'Select a note' },
      { keys: [['Shift', 'Click'], [MOD, 'Click']], label: 'Add to / remove from selection' },
      { keys: [['Drag']], label: 'Marquee select' },
      { keys: [[MOD, 'A']], label: 'Select all notes' },
      { keys: [['Shift', '↑'], ['Shift', '↓']], label: 'Octave shift ±12 (fixes octave errors)' },
      { keys: [['↑'], ['↓']], label: 'Nudge ±1 semitone' },
      { keys: [['M']], label: 'Merge adjacent selected notes' },
      { keys: [['Delete'], ['Backspace']], label: 'Remove selected notes' },
      { keys: [['Esc']], label: 'Clear selection' },
      { keys: [[MOD, 'Z']], label: 'Undo' },
      { keys: [[MOD, 'Shift', 'Z'], ['Ctrl', 'Y']], label: 'Redo' },
    ],
  },
  {
    title: 'View',
    items: [
      { keys: [['Wheel']], label: 'Zoom time at cursor' },
      { keys: [[MOD, 'Wheel'], [ALT, 'Wheel']], label: 'Zoom pitch at cursor' },
      { keys: [['Shift', 'Wheel']], label: 'Scroll time' },
      { keys: [['Space', 'Drag'], ['Middle-drag']], label: 'Pan' },
      { keys: [['+'], ['−']], label: 'Zoom in / out around the playhead' },
      { keys: [['F']], label: 'Auto-fit vocal range' },
      { keys: [['P']], label: 'Show / hide the pitch line at the playhead' },
      { keys: [['I']], label: 'Show / hide inspector' },
    ],
  },
  {
    title: 'Live pitch (microphone)',
    items: [
      { keys: [['V']], label: 'Open / close the live pitch view' },
      { keys: [['Space']], label: 'Start / stop listening (in live view)' },
      { keys: [['F']], label: 'Centre the view on your voice' },
      { keys: [['+'], ['−']], label: 'Show fewer / more notes' },
      { keys: [['Click key']], label: 'Play a reference tone' },
      { keys: [['Drag'], ['Wheel']], label: 'Move / zoom the pitch range' },
      { keys: [['Esc']], label: 'Leave live view' },
    ],
  },
  {
    title: 'Files & export',
    items: [
      { keys: [['O'], [MOD, 'O']], label: 'Open audio or project' },
      { keys: [[MOD, 'S']], label: 'Save project (.contour.json)' },
      { keys: [[MOD, 'E']], label: 'Export: PNG, MIDI, project, data' },
      { keys: [['?']], label: 'Show this panel' },
    ],
  },
];
