import { useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, Download, ExternalLink, MapPin, QrCode, X } from 'lucide-react';
import { useGetMallQrCodeQuery } from '../../store/api/mallApi';
import type { PortalShopUnitItem } from '../../store/api/portalApi';

interface Props {
  unit: PortalShopUnitItem;
  mapUrl: string;
  floorLabel: string;
  onClose: () => void;
}

export default function ShopQrCodeModal({ unit, mapUrl, floorLabel, onClose }: Props) {
  const { data: qrRes, isLoading } = useGetMallQrCodeQuery({ text: mapUrl });
  const [downloading, setDownloading] = useState(false);

  const qrDataUrl: string | undefined = qrRes?.data?.dataUrl;
  const shopName = unit.profile?.brandName || unit.pendingRequest?.brandName || `Unit ${unit.unitNumber}`;
  const category = unit.profile?.tradeCategory || unit.pendingRequest?.tradeCategory || '';

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(mapUrl);
      toast.success('Direct shop map link copied!');
    } catch {
      toast.error('Could not copy link');
    }
  };

  const handleDownloadPoster = async () => {
    if (!qrDataUrl) return;
    setDownloading(true);
    try {
      const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = qrDataUrl;
      });

      const W = 900;
      const H = 1140;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      // Clean white poster background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);

      // Emerald header band
      ctx.fillStyle = '#059669';
      ctx.fillRect(0, 0, W, 190);

      // Property Name
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = '600 24px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((unit.propertyName || 'SHOPPING DIRECTORY').toUpperCase(), W / 2, 68);

      // Brand Name
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 44px system-ui, -apple-system, sans-serif';
      const displayTitle = shopName.length > 26 ? `${shopName.slice(0, 25)}…` : shopName;
      ctx.fillText(displayTitle, W / 2, 134);

      // Unit & Floor pill
      const pillText = `Unit ${unit.unitNumber}${floorLabel ? `  ·  ${floorLabel}` : ''}${category ? `  ·  ${category}` : ''}`;
      ctx.font = '700 24px system-ui, -apple-system, sans-serif';
      const pillW = Math.min(W - 80, ctx.measureText(pillText).width + 64);
      const pillX = (W - pillW) / 2;
      const pillY = 232;
      ctx.fillStyle = '#ecfdf5';
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, 56, 28);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#047857';
      ctx.fillText(pillText, W / 2, pillY + 36);

      // QR Frame
      const qrSize = 540;
      const qrX = (W - qrSize) / 2;
      const qrY = 330;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(qrX - 24, qrY - 24, qrSize + 48, qrSize + 48, 28);
      ctx.fill();
      ctx.stroke();
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

      // Footer instructions
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 30px system-ui, -apple-system, sans-serif';
      ctx.fillText('Scan to Find Our Shop', W / 2, 975);

      ctx.fillStyle = '#64748b';
      ctx.font = '500 22px system-ui, -apple-system, sans-serif';
      ctx.fillText('Opens interactive mall map with direct indoor navigation', W / 2, 1020);

      // Bottom accent bar
      ctx.fillStyle = '#059669';
      ctx.fillRect(0, H - 18, W, 18);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      const safeName = `${shopName}-${unit.unitNumber}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      a.href = url;
      a.download = `${safeName || 'shop'}-qr.png`;
      a.click();
      toast.success('Shop QR poster downloaded!');
    } catch {
      toast.error('Failed to download QR image');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="portal-shop-modal-overlay" onClick={onClose}>
      <div className="portal-shop-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="portal-shop-modal-head">
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <QrCode size={17} /> Direct Shop QR Code
            </h3>
            <span className="portal-shop-modal-sub">
              Print for counter or share on Facebook / Viber
            </span>
          </div>
          <button type="button" className="portal-shop-modal-close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="portal-shop-modal-body" style={{ alignItems: 'center', textAlign: 'center' }}>
          <div className="portal-shop-qr-card">
            <div className="portal-shop-qr-prop">{unit.propertyName}</div>
            <div className="portal-shop-qr-brand">{shopName}</div>
            <div className="portal-shop-qr-unit">
              <MapPin size={12} /> Unit {unit.unitNumber}
              {floorLabel ? ` · ${floorLabel}` : ''}
            </div>

            <div className="portal-shop-qr-box">
              {isLoading ? (
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Generating QR...</span>
              ) : qrDataUrl ? (
                <img src={qrDataUrl} alt={`QR code for ${shopName}`} />
              ) : (
                <span style={{ fontSize: '0.8rem', color: '#ef4444' }}>Failed to generate QR</span>
              )}
            </div>

            <div className="portal-shop-qr-caption">
              Scan to navigate directly to this shop on the mall map
            </div>
          </div>

          <div className="portal-shop-qr-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!qrDataUrl || downloading}
              onClick={handleDownloadPoster}
              style={{ flex: 1, justifyContent: 'center' }}
            >
              <Download size={14} /> {downloading ? 'Preparing...' : 'Download PNG'}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleCopyLink}
              title="Copy direct map link"
            >
              <Copy size={14} /> Copy Link
            </button>
            <a
              href={mapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-sm"
              title="Open Public Map"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
