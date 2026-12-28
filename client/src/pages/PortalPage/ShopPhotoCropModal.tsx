import { useEffect, useRef, useState } from 'react';
import { Check, Move, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

interface Props {
  file: File;
  onCancel: () => void;
  onApply: (croppedFile: File, previewUrl: string, stats: { originalBytes: number; finalBytes: number }) => void;
}

const OUT_WIDTH = 1200;
const OUT_HEIGHT = 675; // 16:9 standard landscape card & map ratio

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ShopPhotoCropModal({ file, onCancel, onApply }: Props) {
  const [imgUrl, setImgUrl] = useState<string>('');
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [processing, setProcessing] = useState(false);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const clampOffset = (nx: number, ny: number, nextZoom: number) => {
    const frame = frameRef.current;
    if (!frame || !natSize) return { x: nx, y: ny };
    const fw = frame.clientWidth;
    const fh = frame.clientHeight;
    const baseScale = Math.max(fw / natSize.w, fh / natSize.h);
    const drawW = natSize.w * baseScale * nextZoom;
    const drawH = natSize.h * baseScale * nextZoom;
    const maxX = Math.max(0, (drawW - fw) / 2);
    const maxY = Math.max(0, (drawH - fh) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  };

  const handleZoomChange = (nextZoom: number) => {
    const z = Math.max(1, Math.min(3, nextZoom));
    setZoom(z);
    setOffset((prev) => clampOffset(prev.x, prev.y, z));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset(clampOffset(dragRef.current.origX + dx, dragRef.current.origY + dy, zoom));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleApply = async () => {
    const img = imgRef.current;
    const frame = frameRef.current;
    if (!img || !frame || !natSize) return;
    setProcessing(true);
    try {
      const fw = frame.clientWidth;
      const fh = frame.clientHeight;
      const baseScale = Math.max(fw / natSize.w, fh / natSize.h);
      const totalScale = baseScale * zoom;

      // Center of the crop frame in source image coordinates
      const srcW = fw / totalScale;
      const srcH = fh / totalScale;
      const srcCenterX = natSize.w / 2 - offset.x / totalScale;
      const srcCenterY = natSize.h / 2 - offset.y / totalScale;
      const sx = Math.max(0, Math.min(natSize.w - srcW, srcCenterX - srcW / 2));
      const sy = Math.max(0, Math.min(natSize.h - srcH, srcCenterY - srcH / 2));

      const canvas = document.createElement('canvas');
      canvas.width = OUT_WIDTH;
      canvas.height = OUT_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.fillStyle = '#0b1612';
      ctx.fillRect(0, 0, OUT_WIDTH, OUT_HEIGHT);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, srcW, srcH, 0, 0, OUT_WIDTH, OUT_HEIGHT);

      // Export compressed JPEG, stepping down quality slightly if still large
      let quality = 0.85;
      let blob: Blob | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
        );
        if (blob && blob.size <= 450 * 1024) break;
        quality -= 0.12;
      }

      if (!blob) throw new Error('Failed to compress photo');
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'shop-photo';
      const outFile = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
      const previewUrl = URL.createObjectURL(outFile);
      onApply(outFile, previewUrl, { originalBytes: file.size, finalBytes: outFile.size });
    } catch {
      onCancel();
    } finally {
      setProcessing(false);
    }
  };

  // Compute rendered image style to match cover + zoom + offset
  const imgStyle = (() => {
    const frame = frameRef.current;
    if (!natSize || !frame) return { opacity: 0 };
    const fw = frame.clientWidth || 480;
    const fh = frame.clientHeight || 270;
    const baseScale = Math.max(fw / natSize.w, fh / natSize.h);
    const drawW = natSize.w * baseScale * zoom;
    const drawH = natSize.h * baseScale * zoom;
    return {
      width: `${drawW}px`,
      height: `${drawH}px`,
      transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)`,
    };
  })();

  return (
    <div className="portal-shop-modal-overlay" style={{ zIndex: 1300 }} onClick={onCancel}>
      <div className="portal-shop-modal" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div className="portal-shop-modal-head">
          <div>
            <h3>Adjust &amp; Crop Shop Photo</h3>
            <span className="portal-shop-modal-sub">
              Drag to position · Auto-compressed to 1200×675 (original {formatBytes(file.size)})
            </span>
          </div>
          <button type="button" className="portal-shop-modal-close" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>

        <div className="portal-shop-modal-body" style={{ gap: 12 }}>
          <div
            ref={frameRef}
            className="portal-shop-crop-stage"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {imgUrl && (
              <img
                ref={imgRef}
                src={imgUrl}
                alt="Crop preview"
                draggable={false}
                className="portal-shop-crop-img"
                style={imgStyle}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  setNatSize({ w: el.naturalWidth, h: el.naturalHeight });
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
              />
            )}
            <div className="portal-shop-crop-grid" aria-hidden="true" />
            <div className="portal-shop-crop-hint">
              <Move size={12} /> Drag to adjust
            </div>
          </div>

          <div className="portal-shop-crop-controls">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleZoomChange(zoom - 0.2)}
              disabled={zoom <= 1}
              aria-label="Zoom out"
            >
              <ZoomOut size={14} />
            </button>
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              onChange={(e) => handleZoomChange(Number(e.target.value))}
              style={{ flex: 1, accentColor: 'var(--accent, #10b981)' }}
            />
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleZoomChange(zoom + 0.2)}
              disabled={zoom >= 3}
              aria-label="Zoom in"
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
              title="Reset position"
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        </div>

        <div className="portal-shop-modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={processing}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleApply} disabled={processing || !natSize}>
            <Check size={14} /> {processing ? 'Compressing...' : 'Apply Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
