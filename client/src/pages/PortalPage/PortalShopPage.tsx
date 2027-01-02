import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Store,
  Edit3,
  Clock,
  Phone,
  MessageCircle,
  ExternalLink,
  Tag,
  Upload,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
  Send,
  RotateCcw,
  Info,
  Image as ImageIcon,
  MapPin,
  QrCode,
  Crop,
} from 'lucide-react';
import {
  useGetPortalShopProfilesQuery,
  useSubmitPortalShopProfileRequestMutation,
  useCancelPortalShopProfileRequestMutation,
  type PortalShopUnitItem,
} from '../../store/api/portalApi';
import { setSelectedPortalUnitId, useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import { SHOP_CATEGORIES } from '../admin/ShopDirectory/shopMapLayout';
import { resolveImageAssetUrl } from '../../utils/unitPhotoCache';
import { triggerHaptic } from '../../utils/haptics';
import ShopPhotoCropModal from './ShopPhotoCropModal';
import ShopQrCodeModal from './ShopQrCodeModal';
import '../admin/BillingPage/BillingPage.css';
import './PortalShopPage.css';

function resolveUnitFloorKey(unit: PortalShopUnitItem): string {
  const label = (unit.floorLabel || '').trim();
  if (label) return label;
  if (unit.floorNumber !== null && unit.floorNumber !== undefined) return `Floor ${unit.floorNumber}`;
  return '';
}

function buildPublicShopMapUrl(unit: PortalShopUnitItem): string {
  const qs = new URLSearchParams();
  qs.set('propertyId', unit.propertyId);
  const floorKey = resolveUnitFloorKey(unit);
  if (floorKey) qs.set('floor', floorKey);
  qs.set('to', `u:${unit.unitId}`);
  return `${window.location.origin}/mall/navigate?${qs.toString()}`;
}

function formatKb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const HOUR_PRESETS = [
  '09:00 AM - 06:00 PM',
  '09:00 AM - 08:00 PM',
  '10:00 AM - 09:00 PM',
  'Daily 09:00 AM - 09:00 PM',
];

interface EditFormState {
  brandName: string;
  tradeCategory: string;
  tradeSubcategory: string;
  description: string;
  openingHours: string;
  contactPhone: string;
  viberNumber: string;
  facebookUrl: string;
}

export default function PortalShopPage() {
  const selectedUnitId = useSelectedPortalUnitId();
  const { data, isLoading, isError, refetch } = useGetPortalShopProfilesQuery(
    selectedUnitId ? { unitId: selectedUnitId } : undefined,
  );
  const [submitRequest, { isLoading: isSubmitting }] = useSubmitPortalShopProfileRequestMutation();
  const [cancelRequest, { isLoading: isCancelling }] = useCancelPortalShopProfileRequestMutation();

  const [editingUnit, setEditingUnit] = useState<PortalShopUnitItem | null>(null);
  const [form, setForm] = useState<EditFormState>({
    brandName: '',
    tradeCategory: 'Other',
    tradeSubcategory: '',
    description: '',
    openingHours: '',
    contactPhone: '',
    viberNumber: '',
    facebookUrl: '',
  });
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [rawPhotoToCrop, setRawPhotoToCrop] = useState<File | null>(null);
  const [qrUnit, setQrUnit] = useState<PortalShopUnitItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const units = data?.units ?? [];
  const totalUnits = data?.totalUnits ?? units.length;
  const pendingCount = units.filter((u) => Boolean(u.pendingRequest)).length;

  const openEditor = (unit: PortalShopUnitItem) => {
    triggerHaptic();
    const src = unit.pendingRequest || unit.profile;
    setForm({
      brandName: src?.brandName || '',
      tradeCategory: src?.tradeCategory || 'Other',
      tradeSubcategory: src?.tradeSubcategory || '',
      description: src?.description || '',
      openingHours: src?.openingHours || '',
      contactPhone: src?.contactPhone || '',
      viberNumber: src?.viberNumber || '',
      facebookUrl: src?.facebookUrl || '',
    });
    setPhotoFile(null);
    const pendingPreview = unit.pendingRequest?.photoDataUrl || null;
    const livePreview = unit.pendingRequest?.removePhoto
      ? null
      : resolveImageAssetUrl(unit.photoUrl) || unit.photoUrl || null;
    setPhotoPreviewUrl(pendingPreview || livePreview);
    setRemovePhoto(Boolean(unit.pendingRequest?.removePhoto));
    setEditingUnit(unit);
  };

  const closeEditor = () => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setEditingUnit(null);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setRemovePhoto(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast.error('Please select a photo 20 MB or smaller.');
      return;
    }
    setRawPhotoToCrop(file);
  };

  const handleCropApply = (
    croppedFile: File,
    previewUrl: string,
    stats: { originalBytes: number; finalBytes: number },
  ) => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(croppedFile);
    setPhotoPreviewUrl(previewUrl);
    setRemovePhoto(false);
    setRawPhotoToCrop(null);
    toast.success(`Photo ready (${formatKb(stats.originalBytes)} → ${formatKb(stats.finalBytes)})`);
  };

  const handleRemovePhoto = () => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setRemovePhoto(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUnit) return;
    if (!form.brandName.trim()) {
      toast.error('Please enter your Shop / Brand Name.');
      return;
    }
    triggerHaptic();
    try {
      const fd = new FormData();
      fd.append('brandName', form.brandName.trim());
      fd.append('tradeCategory', form.tradeCategory || 'Other');
      fd.append('tradeSubcategory', form.tradeSubcategory.trim());
      fd.append('description', form.description.trim());
      fd.append('openingHours', form.openingHours.trim());
      fd.append('contactPhone', form.contactPhone.trim());
      fd.append('viberNumber', form.viberNumber.trim());
      fd.append('facebookUrl', form.facebookUrl.trim());
      if (removePhoto) fd.append('removePhoto', 'true');
      if (photoFile) fd.append('photo', photoFile);

      await submitRequest({ unitId: editingUnit.unitId, formData: fd }).unwrap();
      toast.success('Submitted for Management approval! You will be notified once reviewed.');
      closeEditor();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: { message?: string }; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.message || _errObj.data?.error?.message || 'Failed to submit shop profile.');
    }
  };

  const handleWithdraw = async (requestId: string) => {
    triggerHaptic();
    try {
      await cancelRequest(requestId).unwrap();
      toast.success('Pending request withdrawn.');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.message || 'Failed to withdraw request.');
    }
  };

  return (
    <div className="billing-page portal-shop-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Store size={22} />
          </div>
          <div>
            <h1>My Shop</h1>
            <p>Update your shop profile for the Public Shopping Directory</p>
          </div>
        </div>

        <div className="pms-action-bar">
          <span className="portal-shop-pill">
            {units.length} {units.length === 1 ? 'Unit' : 'Units'}
          </span>
          {pendingCount > 0 && (
            <span className="portal-shop-pill pending">
              <Clock size={12} /> {pendingCount} Pending Approval
            </span>
          )}
          {selectedUnitId && totalUnits > 1 && (
            <button
              type="button"
              className="portal-shop-pill portal-shop-pill-btn"
              onClick={() => {
                triggerHaptic();
                setSelectedPortalUnitId(undefined);
              }}
            >
              Show All Units ({totalUnits})
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="portal-shop-grid">
          {[1, 2].map((i) => (
            <div key={i} className="portal-shop-card" style={{ minHeight: 280, opacity: 0.6 }} />
          ))}
        </div>
      ) : isError ? (
        <div className="portal-shop-card" style={{ padding: 24, textAlign: 'center' }}>
          <p style={{ margin: '0 0 12px', color: 'var(--text-secondary)' }}>
            Could not load your shop profiles right now.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      ) : units.length === 0 ? (
        <div className="portal-shop-card" style={{ padding: 32, textAlign: 'center' }}>
          <Store size={36} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
          <h3 style={{ margin: '0 0 6px' }}>No Active Units Found</h3>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            Once your lease is active, your shop units will appear here for directory customization.
          </p>
        </div>
      ) : (
        <div className="portal-shop-grid">
          {units.map((unit) => {
            const p = unit.profile;
            const pending = unit.pendingRequest;
            const rejected = !pending && unit.latestRequest?.status === 'rejected' ? unit.latestRequest : null;
            const viewInfo = p?.brandName ? p : pending || p;
            const displayPhoto =
              pending?.photoDataUrl ||
              (pending?.removePhoto ? null : resolveImageAssetUrl(unit.photoUrl) || unit.photoUrl);
            const floorText =
              unit.floorLabel ||
              (unit.floorNumber !== null && unit.floorNumber !== undefined ? `Floor ${unit.floorNumber}` : '');

            const badge = pending
              ? { cls: 'pending', icon: <Clock size={11} />, text: 'Pending Approval' }
              : rejected
                ? { cls: 'rejected', icon: <AlertCircle size={11} />, text: 'Changes Declined' }
                : p?.brandName
                  ? { cls: 'live', icon: <CheckCircle2 size={11} />, text: 'Live on Directory' }
                  : { cls: 'empty', icon: <Store size={11} />, text: 'Not Set Up Yet' };

            return (
              <div key={unit.unitId} className="portal-shop-card">
                <div className="portal-shop-card-bar">
                  <span className="portal-shop-unit-chip">
                    Unit {unit.unitNumber}
                    {floorText ? ` · ${floorText}` : ''}
                  </span>
                  <span className={`portal-shop-status-badge ${badge.cls}`}>
                    {badge.icon} {badge.text}
                  </span>
                </div>

                <div className="portal-shop-card-top">
                  {displayPhoto ? (
                    <img
                      src={displayPhoto}
                      alt={viewInfo?.brandName || unit.unitNumber}
                      className="portal-shop-card-img"
                    />
                  ) : (
                    <div className="portal-shop-card-placeholder">
                      <ImageIcon size={28} />
                      <span>No shop photo yet</span>
                    </div>
                  )}
                </div>

                <div className="portal-shop-card-body">
                  <div className="portal-shop-brand-row">
                    <h3 className="portal-shop-brand">
                      {viewInfo?.brandName || 'Unnamed Shop'}
                    </h3>
                    <div className="portal-shop-meta-row">
                      {viewInfo?.tradeCategory && (
                        <span className="portal-shop-cat-badge">
                          <Tag size={11} /> {viewInfo.tradeCategory}
                          {viewInfo.tradeSubcategory && ` · ${viewInfo.tradeSubcategory}`}
                        </span>
                      )}
                      {unit.propertyName && <span>{unit.propertyName}</span>}
                    </div>
                  </div>

                  {viewInfo?.description && <p className="portal-shop-desc">{viewInfo.description}</p>}

                  {(viewInfo?.openingHours || viewInfo?.contactPhone || viewInfo?.viberNumber || viewInfo?.facebookUrl) && (
                    <div className="portal-shop-info-list">
                      {viewInfo.openingHours && (
                        <div className="portal-shop-info-item">
                          <Clock size={14} />
                          <span>{viewInfo.openingHours}</span>
                        </div>
                      )}
                      {viewInfo.contactPhone && (
                        <div className="portal-shop-info-item">
                          <Phone size={14} />
                          <span>{viewInfo.contactPhone}</span>
                        </div>
                      )}
                      {viewInfo.viberNumber && (
                        <div className="portal-shop-info-item">
                          <MessageCircle size={14} />
                          <span>Viber: {viewInfo.viberNumber}</span>
                        </div>
                      )}
                      {viewInfo.facebookUrl && (
                        <div className="portal-shop-info-item">
                          <ExternalLink size={14} />
                          <a href={viewInfo.facebookUrl} target="_blank" rel="noopener noreferrer">
                            {viewInfo.facebookUrl.replace(/^https?:\/\/(www\.)?/i, '')}
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {pending && (
                    <div className="portal-shop-notice pending">
                      <span className="portal-shop-notice-title">
                        <Clock size={13} /> Waiting for Management Review
                      </span>
                      <span>
                        Submitted {new Date(pending.updatedAt).toLocaleDateString()} · Changes will go live once approved.
                      </span>
                    </div>
                  )}

                  {rejected && (
                    <div className="portal-shop-notice rejected">
                      <span className="portal-shop-notice-title">
                        <AlertCircle size={13} /> Management Feedback
                      </span>
                      <span>{rejected.reviewNote || 'Please update your details and resubmit.'}</span>
                    </div>
                  )}

                  <div className="portal-shop-quick-links">
                    <a
                      href={buildPublicShopMapUrl(unit)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="portal-shop-quick-btn"
                      onClick={() => triggerHaptic()}
                      title={
                        unit.placedOnMap === false
                          ? 'Will appear on the map after Management approves your shop profile'
                          : 'View this shop highlighted on the Public Mall Map'
                      }
                    >
                      <MapPin size={13} /> {unit.placedOnMap === false ? 'Map (Pending)' : 'View on Map'}
                    </a>
                    <button
                      type="button"
                      className="portal-shop-quick-btn"
                      onClick={() => {
                        triggerHaptic();
                        setQrUnit(unit);
                      }}
                    >
                      <QrCode size={13} /> Shop QR
                    </button>
                  </div>

                  <div className="portal-shop-card-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => openEditor(unit)}
                    >
                      <Edit3 size={14} />
                      {pending ? 'Edit Pending Request' : p?.brandName ? 'Edit Shop Profile' : 'Set Up Shop Profile'}
                    </button>
                    {pending && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ flex: '0 0 auto' }}
                        disabled={isCancelling}
                        onClick={() => handleWithdraw(pending.id)}
                        title="Cancel pending request"
                      >
                        <RotateCcw size={14} /> Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit / Submit Request Modal */}
      {editingUnit && (
        <div className="portal-shop-modal-overlay" onClick={closeEditor}>
          <div className="portal-shop-modal" onClick={(e) => e.stopPropagation()}>
            <div className="portal-shop-modal-head">
              <div>
                <h3>{editingUnit.pendingRequest ? 'Update Pending Shop Request' : 'Edit Shop Profile'}</h3>
                <span className="portal-shop-modal-sub">
                  Unit {editingUnit.unitNumber}
                  {resolveUnitFloorKey(editingUnit) ? ` · ${resolveUnitFloorKey(editingUnit)}` : ''} · {editingUnit.propertyName}
                </span>
              </div>
              <button type="button" className="portal-shop-modal-close" onClick={closeEditor}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
              <div className="portal-shop-modal-body">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />

                {/* Shop Photo / Logo */}
                <div className="portal-shop-photo-upload">
                  <div className="portal-shop-photo-preview">
                    {photoPreviewUrl ? (
                      <img src={photoPreviewUrl} alt="Shop preview" />
                    ) : (
                      <Store size={26} />
                    )}
                  </div>
                  <div className="portal-shop-photo-controls">
                    <strong>Shop Photo / Logo</strong>
                    <span>Auto-cropped (16:9) &amp; compressed for crisp display on Map &amp; Directory</span>
                    <div className="portal-shop-photo-btns">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={13} /> {photoPreviewUrl ? 'Change & Crop' : 'Upload Photo'}
                      </button>
                      {photoFile && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setRawPhotoToCrop(photoFile)}
                          title="Re-adjust crop"
                        >
                          <Crop size={13} /> Crop
                        </button>
                      )}
                      {photoPreviewUrl && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: '#ef4444' }}
                          onClick={handleRemovePhoto}
                        >
                          <Trash2 size={13} /> Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="portal-shop-form-grid">
                  <div className="portal-shop-field">
                    <label>Unit / Shop No.</label>
                    <input
                      type="text"
                      value={editingUnit.unitNumber}
                      readOnly
                      disabled
                      style={{ opacity: 0.72, cursor: 'not-allowed' }}
                    />
                  </div>

                  <div className="portal-shop-field">
                    <label>Floor</label>
                    <input
                      type="text"
                      value={resolveUnitFloorKey(editingUnit) || '—'}
                      readOnly
                      disabled
                      style={{ opacity: 0.72, cursor: 'not-allowed' }}
                    />
                  </div>

                  <div className="portal-shop-field full">
                    <label>Shop / Brand Name *</label>
                    <input
                      type="text"
                      required
                      maxLength={150}
                      placeholder="e.g. Golden Lotus Fashion"
                      value={form.brandName}
                      onChange={(e) => setForm((f) => ({ ...f, brandName: e.target.value }))}
                    />
                  </div>

                  <div className="portal-shop-field">
                    <label>Trade Category</label>
                    <select
                      value={form.tradeCategory}
                      onChange={(e) => setForm((f) => ({ ...f, tradeCategory: e.target.value }))}
                    >
                      {SHOP_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="portal-shop-field">
                    <label>Sub-Category (Optional)</label>
                    <input
                      type="text"
                      maxLength={100}
                      placeholder="e.g. Women's Wear, Coffee"
                      value={form.tradeSubcategory}
                      onChange={(e) => setForm((f) => ({ ...f, tradeSubcategory: e.target.value }))}
                    />
                  </div>

                  <div className="portal-shop-field full">
                    <label>Opening Hours</label>
                    <input
                      type="text"
                      maxLength={150}
                      placeholder="e.g. 09:00 AM - 08:00 PM (Mon - Sun)"
                      value={form.openingHours}
                      onChange={(e) => setForm((f) => ({ ...f, openingHours: e.target.value }))}
                    />
                    <div className="portal-shop-hour-presets">
                      {HOUR_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className="portal-shop-preset-chip"
                          onClick={() => setForm((f) => ({ ...f, openingHours: preset }))}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="portal-shop-field">
                    <label>Contact Phone</label>
                    <input
                      type="tel"
                      maxLength={50}
                      placeholder="e.g. 09-791234567"
                      value={form.contactPhone}
                      onChange={(e) => setForm((f) => ({ ...f, contactPhone: e.target.value }))}
                    />
                  </div>

                  <div className="portal-shop-field">
                    <label>Viber Number</label>
                    <input
                      type="tel"
                      maxLength={50}
                      placeholder="e.g. 09-791234567"
                      value={form.viberNumber}
                      onChange={(e) => setForm((f) => ({ ...f, viberNumber: e.target.value }))}
                    />
                  </div>

                  <div className="portal-shop-field full">
                    <label>Facebook Page Link</label>
                    <input
                      type="text"
                      maxLength={300}
                      placeholder="e.g. https://facebook.com/yourshop"
                      value={form.facebookUrl}
                      onChange={(e) => setForm((f) => ({ ...f, facebookUrl: e.target.value }))}
                    />
                  </div>

                  <div className="portal-shop-field full">
                    <label>Shop Description</label>
                    <textarea
                      maxLength={1500}
                      placeholder="Tell visitors what products or services your shop offers..."
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="portal-shop-approval-hint">
                  <Info size={15} />
                  <span>
                    Your update will be sent to Management for approval. Once approved, it goes live automatically on the Public Shopping Directory.
                  </span>
                </div>
              </div>

              <div className="portal-shop-modal-foot">
                <button type="button" className="btn btn-ghost" onClick={closeEditor} disabled={isSubmitting}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                  <Send size={14} /> {isSubmitting ? 'Submitting...' : 'Submit for Approval'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {rawPhotoToCrop && (
        <ShopPhotoCropModal
          file={rawPhotoToCrop}
          onCancel={() => setRawPhotoToCrop(null)}
          onApply={handleCropApply}
        />
      )}

      {qrUnit && (
        <ShopQrCodeModal
          unit={qrUnit}
          mapUrl={buildPublicShopMapUrl(qrUnit)}
          floorLabel={resolveUnitFloorKey(qrUnit)}
          onClose={() => setQrUnit(null)}
        />
      )}
    </div>
  );
}
