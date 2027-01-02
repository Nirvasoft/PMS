import { triggerBlobDownload } from '../../utils/downloadFile';

export interface SecurityUserRef {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin?: boolean;
}

export const PAGE_SIZE = 25;

export function extractError(err: unknown, fallback: string): string {
  const e = err as { data?: { errors?: Array<{ message: string }>; message?: string } };
  return e?.data?.errors?.[0]?.message || e?.data?.message || fallback;
}

export function downloadFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8') {
  triggerBlobDownload(new Blob([content], { type: mimeType }), filename);
}

export function escapeCsvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`sec-switch${checked ? ' is-on' : ''}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <span className="sec-switch-thumb" />
    </button>
  );
}
