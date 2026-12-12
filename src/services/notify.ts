import { useStudio, type Toast } from '../state/store';

/** Small, self-dismissing status messages (exports, project open/save, errors). */

let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function notify(text: string, kind: Toast['kind'] = 'info', ms = kind === 'error' ? 7000 : 4000): number {
  const id = nextId++;
  useStudio.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
  return id;
}

export function dismissToast(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  useStudio.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
