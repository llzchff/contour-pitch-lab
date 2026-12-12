import { useEffect, useId, useRef, type ReactNode } from 'react';
import { closeModal } from '../../services/modal';
import { CloseIcon } from '../ui/icons';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Dialog shell: dimmed backdrop, focus moved in on open and restored on
 * close, Tab kept inside, click outside or Esc (handled globally) to close.
 */
export function Modal({
  title,
  subtitle,
  width = 720,
  children,
  footer,
  onClose = closeModal,
  role = 'dialog',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  width?: number;
  children: ReactNode;
  footer?: ReactNode;
  onClose?: () => void;
  role?: 'dialog' | 'alertdialog';
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = panel.current!;
    const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? el;
    first.focus({ preventScroll: true });
    return () => previous?.focus?.({ preventScroll: true });
  }, []);

  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const items = [...panel.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-obsidian/70 p-6 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={trapTab}
        style={{ width: `min(${width}px, 100%)` }}
        className="flex max-h-[calc(100vh-48px)] flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-[0_30px_80px_-20px_rgb(0_0_0/0.75)] outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold tracking-tight text-ink">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-[12px] text-ink-3">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Close"
            title="Close (Esc)"
            onClick={onClose}
            className="-mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-raised hover:text-ink"
          >
            <CloseIcon size={14} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-line bg-obsidian/40 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}
