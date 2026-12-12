/**
 * Saves a Blob as a file via a temporary object URL. The URL is revoked
 * shortly after the download starts, and any URL still outstanding is
 * revoked when the page is hidden, so exports never leak object URLs.
 */

const live = new Set<string>();
const REVOKE_AFTER_MS = 1500;

function revoke(url: string): void {
  if (!live.delete(url)) return;
  URL.revokeObjectURL(url);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => [...live].forEach(revoke));
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  live.add(url);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => revoke(url), REVOKE_AFTER_MS);
}

/** Object URLs created here and not yet revoked (for diagnostics and tests). */
export function liveDownloadUrls(): number {
  return live.size;
}
