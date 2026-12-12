import { useStudio, type ModalState } from '../state/store';

export function openModal(modal: ModalState): void {
  useStudio.setState({ modal });
}

/** Closes the open dialog. A confirm dialog closed this way counts as cancelled. */
export function closeModal(): void {
  const m = useStudio.getState().modal;
  useStudio.setState({ modal: null });
  if (m?.kind === 'confirm') m.onCancel?.();
}

export function toggleShortcuts(): void {
  const m = useStudio.getState().modal;
  if (m?.kind === 'shortcuts') useStudio.setState({ modal: null });
  else if (!m) useStudio.setState({ modal: { kind: 'shortcuts' } });
}
