import { useStudio } from '../../state/store';
import { ExportDialog } from '../export/ExportDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { ShortcutsDialog } from './ShortcutsDialog';

/** Renders whichever dialog the store says is open (at most one). */
export function ModalHost() {
  const modal = useStudio((s) => s.modal);
  if (!modal) return null;
  if (modal.kind === 'shortcuts') return <ShortcutsDialog />;
  if (modal.kind === 'export') return <ExportDialog tab={modal.tab} />;
  return <ConfirmDialog req={modal} />;
}
