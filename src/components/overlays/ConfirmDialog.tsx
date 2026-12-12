import { useStudio, type ConfirmRequest } from '../../state/store';
import { closeModal } from '../../services/modal';
import { Button } from '../ui/controls';
import { Modal } from './Modal';

export function ConfirmDialog({ req }: { req: ConfirmRequest }) {
  const run = (fn?: () => void) => {
    useStudio.setState({ modal: null });
    fn?.();
  };
  return (
    <Modal
      title={req.title}
      width={480}
      role="alertdialog"
      footer={
        <>
          <Button variant="subtle" onClick={closeModal}>
            Cancel
          </Button>
          {req.secondaryLabel && <Button onClick={() => run(req.onSecondary)}>{req.secondaryLabel}</Button>}
          <Button data-autofocus variant={req.tone === 'danger' ? 'danger' : 'primary'} onClick={() => run(req.onConfirm)}>
            {req.confirmLabel}
          </Button>
        </>
      }
    >
      <p className="px-5 py-4 text-[13px] leading-relaxed text-ink-2">{req.body}</p>
    </Modal>
  );
}
