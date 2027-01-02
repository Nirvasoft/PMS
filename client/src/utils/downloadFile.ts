/**
 * Trigger a browser file download from an existing URL (blob:, data:, or same-origin URL).
 * Automatically revokes `blob:` URLs after `revokeAfterMs` (default 60s when not overridden).
 */
export function triggerUrlDownload(url: string, filename: string, revokeAfterMs = 60_000): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (url.startsWith('blob:') && revokeAfterMs >= 0) {
    window.setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
  }
}

/**
 * Trigger a browser file download from a Blob and safely revoke its temporary object URL.
 */
export function triggerBlobDownload(blob: Blob, filename: string, revokeAfterMs = 1000): void {
  const url = URL.createObjectURL(blob);
  triggerUrlDownload(url, filename, revokeAfterMs);
}
