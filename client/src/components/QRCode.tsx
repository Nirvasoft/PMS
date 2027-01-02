import { useEffect, useRef, useCallback, type CSSProperties } from 'react';
import { useGetMallQrCodeQuery, useLazyGetMallQrCodeQuery } from '../store/api/mallApi';

/**
 * Scannable QR code rendered from the server-side `qrcode` encoder
 * (`GET /api/v1/public/mall/qr`). The encoded text never leaves our own backend.
 *
 * Rendered into a <canvas> so callers (e.g. the visitor-pass print flow) can copy
 * the pixels via `canvas.toDataURL()`; a data: URL image never taints the canvas.
 */

interface QRCodeProps {
  value: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}

function extractDataUrl(res: unknown): string {
  const dataUrl = (res as { data?: { dataUrl?: unknown } } | undefined)?.data?.dataUrl;
  return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '';
}

export function QRCode({ value, size = 120, className, style }: QRCodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { data } = useGetMallQrCodeQuery({ text: value }, { skip: !value });
  const dataUrl = extractDataUrl(data);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    if (!dataUrl) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) ctx.drawImage(img, 0, 0, size, size);
    };
    img.src = dataUrl;
    return () => {
      cancelled = true;
    };
  }, [dataUrl, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className={className}
      style={style}
      role="img"
      aria-label="QR code"
    />
  );
}

/** Returns a callback that downloads the QR code for `value` as a PNG. */
export function useQRDownload() {
  const [fetchQr] = useLazyGetMallQrCodeQuery();
  return useCallback(
    async (value: string, filename: string) => {
      const dataUrl = extractDataUrl(await fetchQr({ text: value }, true).unwrap().catch(() => undefined));
      if (!dataUrl) return;
      const link = document.createElement('a');
      link.download = `${filename}.png`;
      link.href = dataUrl;
      link.click();
    },
    [fetchQr],
  );
}
