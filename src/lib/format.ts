/** mm:ss.mmm — for transport and note timing readouts. */
export function formatClock(seconds: number, ms = true): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const base = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  if (!ms) return base;
  return `${base}.${String(Math.floor((s % 1) * 1000)).padStart(3, '0')}`;
}

/** Compact duration: "3:21", "0:04.2". */
export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (seconds < 10) return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(1)} Hz`;
}

export function formatRate(sr: number): string {
  const digits = sr % 1000 === 0 ? 0 : sr % 100 === 0 ? 1 : 2;
  return `${(sr / 1000).toFixed(digits)} kHz`;
}

export function channelLabel(n: number): string {
  return n === 1 ? 'Mono' : n === 2 ? 'Stereo' : `${n} ch`;
}
