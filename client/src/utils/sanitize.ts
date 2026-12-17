/**
 * HTML escaping and URL validation helpers for safe rendering in print popups
 * and external link navigation.
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeInternalPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  return trimmed.startsWith('/') && !trimmed.startsWith('//');
}

export function isSafeImageDataUrl(rawUrl: string): boolean {
  return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(rawUrl.trim());
}
