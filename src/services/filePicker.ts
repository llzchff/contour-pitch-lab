import { ACCEPT_ATTRIBUTE, isAcceptedFile } from '../audio/decoder';
import { createDemoFile } from '../audio/demo';
import { hasUnsavedWork, useStudio } from '../state/store';
import { notify } from './notify';
import { openProjectFile, saveProject } from './project';
import { closeSession, loadFile } from './session';

const PROJECT_ACCEPT = '.json,application/json';

export function isProjectFile(file: File): boolean {
  return /\.json$/i.test(file.name) || file.type === 'application/json';
}

/**
 * The picker's <input> is attached (hidden) while the OS dialog is open, which
 * every browser supports, and removed on `change` or `cancel`. Browsers
 * without the `cancel` event leave it behind on a cancelled dialog, so any
 * leftover is removed when the next picker opens: never more than one.
 */
let activeInput: HTMLInputElement | null = null;

/** Opens the OS file picker for audio, a project, or either. */
export function openFilePicker(kind: 'any' | 'audio' | 'project' = 'any'): void {
  activeInput?.remove();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = kind === 'audio' ? ACCEPT_ATTRIBUTE : kind === 'project' ? PROJECT_ACCEPT : `${ACCEPT_ATTRIBUTE},${PROJECT_ACCEPT}`;
  input.style.display = 'none';
  input.setAttribute('data-file-picker', '');
  const release = () => {
    input.remove();
    if (activeInput === input) activeInput = null;
  };
  input.addEventListener(
    'change',
    () => {
      const file = input.files?.[0];
      release();
      if (file) void openAnyFile(file);
    },
    { once: true },
  );
  input.addEventListener('cancel', release, { once: true });
  activeInput = input;
  document.body.appendChild(input);
  input.click();
}

/** Routes a picked or dropped file: projects open as projects, audio loads as a take. */
export async function openAnyFile(file: File): Promise<void> {
  if (isProjectFile(file)) return openProjectFile(file);
  const s = useStudio.getState();
  if (!isAcceptedFile(file) && s.status === 'ready') {
    notify(`“${file.name}” isn't an audio or project file. Use WAV, MP3, FLAC, M4A or a .contour.json project.`, 'error');
    return;
  }
  loadAudioGuarded(file);
}

/** Loads a take, asking first when it would replace unsaved edits. */
export function loadAudioGuarded(file: File): void {
  const s = useStudio.getState();
  if (s.status === 'ready' && s.audio && hasUnsavedWork(s)) {
    useStudio.setState({
      modal: {
        kind: 'confirm',
        title: `Replace “${s.audio.fileName}”?`,
        body: `You have unsaved edits. Opening “${file.name}” replaces the current take. Save a project to keep your note edits, ceiling and transposition.`,
        confirmLabel: 'Replace',
        tone: 'danger',
        secondaryLabel: 'Save project, then open',
        onConfirm: () => void loadFile(file),
        onSecondary: () => {
          saveProject();
          void loadFile(file);
        },
      },
    });
    return;
  }
  void loadFile(file);
}

/** Closes the take, asking first when that would discard unsaved edits. */
export function closeSessionGuarded(): void {
  const s = useStudio.getState();
  if (s.audio && hasUnsavedWork(s)) {
    useStudio.setState({
      modal: {
        kind: 'confirm',
        title: `Close “${s.audio.fileName}”?`,
        body: 'You have unsaved edits. Save a project to keep your note edits, ceiling and transposition.',
        confirmLabel: 'Close without saving',
        tone: 'danger',
        secondaryLabel: 'Save project, then close',
        onConfirm: closeSession,
        onSecondary: () => {
          saveProject();
          closeSession();
        },
      },
    });
    return;
  }
  closeSession();
}

let demoBusy = false;
/**
 * Rendered once per page: Web Audio's vectorised DSP can differ in the last
 * float bit between renders, so reusing the file keeps it byte-identical
 * (same fingerprint for projects) and skips the re-render.
 */
let demoFile: File | null = null;

/** Synthesises the demo phrase with Web Audio and runs it through the normal pipeline. */
export async function loadDemo(): Promise<void> {
  if (demoBusy) return;
  demoBusy = true;
  try {
    demoFile ??= await createDemoFile();
    loadAudioGuarded(demoFile);
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    demoBusy = false;
  }
}

/** First usable file from a DataTransfer: audio or a project. */
export function fileFromDataTransfer(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  const files = Array.from(dt.files);
  return (
    files.find((f) => /\.(wav|mp3|flac|m4a)$/i.test(f.name) || f.type.startsWith('audio/')) ??
    files.find(isProjectFile) ??
    files[0] ??
    null
  );
}
