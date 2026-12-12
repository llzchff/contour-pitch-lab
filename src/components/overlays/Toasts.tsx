import { dismissToast } from '../../services/notify';
import { useStudio } from '../../state/store';
import { AlertIcon, CheckIcon, InfoIcon } from '../ui/icons';

export function Toasts() {
  const toasts = useStudio((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-[92px] right-4 z-[70] flex w-[min(420px,calc(100vw-32px))] flex-col items-end gap-2" role="status" aria-live="polite" aria-label="Notifications">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismissToast(t.id)}
          title="Dismiss"
          className={`pointer-events-auto flex max-w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-[12.5px] leading-snug shadow-[0_12px_32px_-12px_rgb(0_0_0/0.7)] backdrop-blur ${
            t.kind === 'error'
              ? 'border-alert/40 bg-[#2a1219]/95 text-[#fecdd3]'
              : t.kind === 'success'
                ? 'border-line-strong bg-raised/95 text-ink'
                : 'border-line-strong bg-raised/95 text-ink-2'
          }`}
        >
          <span className={`mt-px shrink-0 ${t.kind === 'error' ? 'text-alert' : t.kind === 'success' ? 'text-[#34D399]' : 'text-contour'}`}>
            {t.kind === 'error' ? <AlertIcon size={14} /> : t.kind === 'success' ? <CheckIcon size={14} /> : <InfoIcon size={14} />}
          </span>
          <span>{t.text}</span>
        </button>
      ))}
    </div>
  );
}
