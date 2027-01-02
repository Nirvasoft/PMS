import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetPortalBrandingQuery,
  useUpdatePortalBrandingMutation,
  useUploadPortalBrandingLogoMutation,
  type PortalBranding,
} from '../../../store/api/portalApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useAppSelector } from '../../../store';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import {
  Palette,
  Eye,
  Image,
  Type,
  Mail,
  Phone,
  ToggleLeft,
  Building2,
  Bell,
  LayoutDashboard,
  Receipt,
  Wrench,
  CalendarDays,
  Megaphone,
  FileText,
  Store,
  UserPlus,
  Truck,
  Users,
  FileCheck,
  Sun,
  Moon,
  Upload,
  Trash2,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import './PortalBrandingPage.css';

const PORTAL_TITLE_MAX = 60;
const WELCOME_MESSAGE_MAX = 100;

type PortalFeatureKey =
  | 'showOnlinePayment'
  | 'showMaintenance'
  | 'showShop'
  | 'showVisitors'
  | 'showBookings'
  | 'showCommunity'
  | 'showMoveRequests'
  | 'showResidents'
  | 'showKyc';

const FEATURE_TOGGLES: Array<{
  key: PortalFeatureKey;
  label: string;
  desc: string;
}> = [
  {
    key: 'showOnlinePayment',
    label: 'Online Payment & Slip Upload',
    desc: 'Allow tenants to upload payment slips and view slip verification status',
  },
  {
    key: 'showMaintenance',
    label: 'Maintenance Requests',
    desc: 'Allow tenants to submit and track maintenance tickets',
  },
  {
    key: 'showShop',
    label: 'My Shop Profile',
    desc: 'Allow tenants to manage their Public Shopping Directory shop listing & QR code',
  },
  {
    key: 'showVisitors',
    label: 'Visitors & Passes',
    desc: 'Allow tenants to pre-register guests and generate visitor entry passes',
  },
  {
    key: 'showBookings',
    label: 'Facility Bookings',
    desc: 'Allow tenants to reserve shared building facilities',
  },
  {
    key: 'showCommunity',
    label: 'Community Board',
    desc: 'Show property announcements, polls, and tenant complaints',
  },
  {
    key: 'showMoveRequests',
    label: 'Move Requests',
    desc: 'Allow tenants to submit move-in and move-out schedule requests',
  },
  {
    key: 'showResidents',
    label: 'Residents',
    desc: 'Allow tenants to manage household members and co-residents',
  },
  {
    key: 'showKyc',
    label: 'KYC Documents',
    desc: 'Allow tenants to upload and view identity verification documents',
  },
];

export default function PortalBrandingPage() {
  const navigate = useNavigate();
  const activeProperty = useSelectedPropertyFilter();
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const properties = propertiesData?.data || [];
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const scopeProperties = scopeData?.data || [];
  const selectedProperty = activeProperty || scopeProperties[0]?.id || properties[0]?.id || '';

  return (
    <div className="pb-page">
      {selectedProperty ? (
        <BrandingWorkspace propertyId={selectedProperty} onClose={() => navigate('/dashboard')} />
      ) : (
        <>
          <div className="page-header">
            <div className="page-title-row">
              <div className="page-icon-lg">
                <Palette size={22} />
              </div>
              <div>
                <h1>Portal Branding</h1>
              </div>
            </div>
            <div className="pms-action-bar">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => navigate('/dashboard')}
              >
                Close
              </button>
            </div>
          </div>
          <div className="pb-frame" style={{ textAlign: 'center', padding: 48 }}>
            <p className="text-muted">Please select a property from the sidebar to configure portal branding.</p>
          </div>
        </>
      )}
    </div>
  );
}

function BrandingWorkspace({
  propertyId,
  onClose,
}: {
  propertyId: string;
  onClose: () => void;
}) {
  const appTheme = useAppSelector((s) => s.theme.mode);
  const { data, isLoading } = useGetPortalBrandingQuery(propertyId);
  const [updateBranding, { isLoading: saving }] = useUpdatePortalBrandingMutation();
  const [uploadLogo, { isLoading: uploadingLogo }] = useUploadPortalBrandingLogoMutation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState<Partial<PortalBranding>>({});
  const [hasChanges, setHasChanges] = useState(false);
  const [previewLight, setPreviewLight] = useState(appTheme === 'light');

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file (PNG, SVG, JPG, WebP)');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Logo image must be smaller than 5 MB');
      return;
    }
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const res = await uploadLogo(fd).unwrap();
      update('logoUrl', res.logoUrl);
      toast.success('Logo uploaded — click Save Changes to apply');
    } catch {
      toast.error('Failed to upload logo');
    }
  };

  useEffect(() => {
    setPreviewLight(appTheme === 'light');
  }, [appTheme]);

  useEffect(() => {
    if (data) {
      setForm({ ...data });
      setHasChanges(false);
    }
  }, [data]);

  const update = <K extends keyof PortalBranding>(key: K, value: PortalBranding[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setHasChanges(true);
  };

  const handleReset = () => {
    if (data) {
      setForm({ ...data });
      setHasChanges(false);
    }
  };

  const handleSave = async () => {
    const trimmedWelcome = (form.welcomeMessage || '').slice(0, WELCOME_MESSAGE_MAX);
    const trimmedTitle = form.portalTitle ? form.portalTitle.slice(0, PORTAL_TITLE_MAX) : null;
    try {
      await updateBranding({
        propertyId,
        data: {
          ...form,
          portalTitle: trimmedTitle,
          welcomeMessage: trimmedWelcome,
        },
      }).unwrap();
      toast.success('Portal branding saved');
      setHasChanges(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.message || 'Failed to save branding');
    }
  };

  const titleLength = (form.portalTitle || '').length;
  const welcomeLength = (form.welcomeMessage || '').length;
  const welcomeCountClass =
    welcomeLength >= WELCOME_MESSAGE_MAX
      ? 'is-limit'
      : welcomeLength >= WELCOME_MESSAGE_MAX - 15
        ? 'is-warn'
        : '';

  const previewNavItems = [
    { label: 'Dashboard', icon: <LayoutDashboard size={13} />, visible: true, active: true },
    { label: 'Invoices', icon: <Receipt size={13} />, visible: true, active: false },
    { label: 'Maintenance', icon: <Wrench size={13} />, visible: form.showMaintenance !== false, active: false },
    { label: 'My Lease', icon: <FileText size={13} />, visible: true, active: false },
    { label: 'My Shop', icon: <Store size={13} />, visible: form.showShop !== false, active: false },
    { label: 'Visitors', icon: <UserPlus size={13} />, visible: form.showVisitors !== false, active: false },
    { label: 'Bookings', icon: <CalendarDays size={13} />, visible: form.showBookings !== false, active: false },
    { label: 'Community', icon: <Megaphone size={13} />, visible: form.showCommunity !== false, active: false },
    { label: 'Move Requests', icon: <Truck size={13} />, visible: form.showMoveRequests !== false, active: false },
    { label: 'Residents', icon: <Users size={13} />, visible: form.showResidents !== false, active: false },
    { label: 'KYC', icon: <FileCheck size={13} />, visible: form.showKyc !== false, active: false },
  ].filter((item) => item.visible);

  return (
    <>
      {/* Standard Header + Top-Right Action Bar */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Palette size={22} />
          </div>
          <div>
            <h1>Portal Branding</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          {hasChanges && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={handleReset}
              disabled={saving}
            >
              <RotateCcw size={14} />
              <span>Reset</span>
            </button>
          )}
          <PermissionGuard permission="community-branding.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={handleSave}
              disabled={saving || !hasChanges}
            >
              {saving && <Loader2 size={14} className="spin" />}
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>

      {/* Standard Full-Height Frame */}
      <section className="pb-frame">
        {isLoading ? (
          <TableSkeleton columns={4} rows={6} />
        ) : (
          <div className="pb-layout">
            {/* Left: Settings Sections */}
            <div className="pb-editor-col">
              {/* Visual Identity */}
              <div className="pb-section">
                <div className="pb-section-head">
                  <h3 className="pb-section-title">
                    <Image size={16} /> Visual Identity
                  </h3>
                  <span className="pb-section-hint">Portal title &amp; logo</span>
                </div>

                <div className="pb-field">
                  <div className="pb-field-label-row">
                    <label htmlFor="pb-portal-title">Portal Title</label>
                    <span className={`pb-char-count${titleLength >= PORTAL_TITLE_MAX ? ' is-limit' : ''}`}>
                      {titleLength} / {PORTAL_TITLE_MAX}
                    </span>
                  </div>
                  <input
                    id="pb-portal-title"
                    type="text"
                    className="pb-input"
                    value={form.portalTitle || ''}
                    onChange={(e) => update('portalTitle', e.target.value.slice(0, PORTAL_TITLE_MAX) || null)}
                    placeholder="Tenant Portal"
                    maxLength={PORTAL_TITLE_MAX}
                  />
                  <span className="pb-helper">Displayed in the Tenant Portal topbar and sidebar (defaults to Tenant Portal)</span>
                </div>

                <div className="pb-field">
                  <label>Portal Logo</label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml,image/webp"
                    style={{ display: 'none' }}
                    onChange={handleLogoFileChange}
                  />
                  <div className="pb-logo-picker">
                    <div className="pb-logo-thumb" aria-hidden="true">
                      {form.logoUrl ? (
                        <img src={form.logoUrl} alt="Logo preview" />
                      ) : (
                        <Building2 size={28} style={{ color: 'var(--text-muted)' }} />
                      )}
                    </div>
                    <div className="pb-logo-actions">
                      <button
                        type="button"
                        className="pms-act-btn pms-act-btn--outline"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingLogo}
                      >
                        {uploadingLogo ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                        <span>{uploadingLogo ? 'Uploading...' : 'Upload Logo'}</span>
                      </button>
                      {data?.propertyCoverImageUrl && (
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--outline"
                          onClick={() => update('logoUrl', data.propertyCoverImageUrl || null)}
                        >
                          <Building2 size={14} />
                          <span>Use Property Image</span>
                        </button>
                      )}
                      {data?.companyLogoUrl && (
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--outline"
                          onClick={() => update('logoUrl', data.companyLogoUrl || null)}
                        >
                          <Image size={14} />
                          <span>Use Company Logo</span>
                        </button>
                      )}
                      {form.logoUrl && (
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--danger"
                          onClick={() => update('logoUrl', null)}
                        >
                          <Trash2 size={14} />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <span className="pb-helper">PNG, SVG, JPG or WebP recommended (square or landscape, e.g. 200 × 80px or 200 × 200px, max 5 MB)</span>
                </div>
              </div>

              {/* Content & Support */}
              <div className="pb-section">
                <div className="pb-section-head">
                  <h3 className="pb-section-title">
                    <Type size={16} /> Content &amp; Support
                  </h3>
                  <span className="pb-section-hint">Shown on tenant dashboard</span>
                </div>

                <div className="pb-field">
                  <div className="pb-field-label-row">
                    <label htmlFor="pb-welcome-msg">Welcome Message</label>
                    <span className={`pb-char-count${welcomeCountClass ? ` ${welcomeCountClass}` : ''}`}>
                      {welcomeLength} / {WELCOME_MESSAGE_MAX}
                    </span>
                  </div>
                  <textarea
                    id="pb-welcome-msg"
                    className="pb-textarea"
                    value={form.welcomeMessage || ''}
                    onChange={(e) => update('welcomeMessage', e.target.value.slice(0, WELCOME_MESSAGE_MAX))}
                    rows={3}
                    maxLength={WELCOME_MESSAGE_MAX}
                    placeholder="Welcome to your tenant portal"
                  />
                  <span className="pb-helper">
                    Short greeting shown on the Tenant Portal dashboard hero card (max {WELCOME_MESSAGE_MAX} characters)
                  </span>
                </div>

                <div className="pb-grid-2">
                  <div className="pb-field">
                    <label htmlFor="pb-support-email">Support Email</label>
                    <div className="pb-input-icon-wrap">
                      <Mail size={15} className="pb-input-icon" />
                      <input
                        id="pb-support-email"
                        type="email"
                        className="pb-input"
                        value={form.supportEmail || ''}
                        onChange={(e) => update('supportEmail', e.target.value || null)}
                        placeholder="support@property.com"
                      />
                    </div>
                  </div>
                  <div className="pb-field">
                    <label htmlFor="pb-support-phone">Support Phone</label>
                    <div className="pb-input-icon-wrap">
                      <Phone size={15} className="pb-input-icon" />
                      <input
                        id="pb-support-phone"
                        type="text"
                        className="pb-input"
                        value={form.supportPhone || ''}
                        onChange={(e) => update('supportPhone', e.target.value || null)}
                        placeholder="+95 9 123 456 789"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Portal Modules */}
              <div className="pb-section">
                <div className="pb-section-head">
                  <h3 className="pb-section-title">
                    <ToggleLeft size={16} /> Portal Features
                  </h3>
                  <span className="pb-section-hint">Control tenant visibility</span>
                </div>

                <div className="pb-toggle-list">
                  {FEATURE_TOGGLES.map((feat) => {
                    const isOn = form[feat.key] !== false;
                    return (
                      <div key={feat.key} className="pb-toggle-row">
                        <div>
                          <div className="pb-toggle-title">{feat.label}</div>
                          <div className="pb-toggle-desc">{feat.desc}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isOn}
                          aria-label={feat.label}
                          className={`pb-switch${isOn ? ' is-on' : ''}`}
                          onClick={() => update(feat.key, !isOn)}
                        >
                          <span className="pb-switch-thumb" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Realistic Live Preview */}
            <aside className="pb-preview-card">
              <div className="pb-preview-head">
                <div className="pb-preview-head-left">
                  <Eye size={14} />
                  <span>Live Preview</span>
                </div>
                <button
                  type="button"
                  className="pb-preview-mode-btn"
                  onClick={() => setPreviewLight((v) => !v)}
                >
                  {previewLight ? <Moon size={12} /> : <Sun size={12} />}
                  <span>{previewLight ? 'Dark' : 'Light'}</span>
                </button>
              </div>

              <div className="pb-preview-stage">
                <div className={`pb-mock-shell${previewLight ? ' is-light' : ''}`}>
                  {/* Mock Topbar */}
                  <div className="pb-mock-topbar">
                    <div className="pb-mock-brand">
                      {form.logoUrl ? (
                        <img
                          src={form.logoUrl}
                          alt="Logo"
                          style={{ height: 30, width: 'auto', maxWidth: 96, objectFit: 'contain', borderRadius: 6 }}
                        />
                      ) : (
                        <span
                          className="pb-mock-logo-badge"
                          style={{ backgroundColor: '#10b981' }}
                        >
                          <Building2 size={13} />
                        </span>
                      )}
                      <span className="pb-mock-brand-title">
                        {form.portalTitle?.trim() || 'Tenant Portal'}
                      </span>
                    </div>
                    <Bell size={14} style={{ opacity: 0.65 }} />
                  </div>

                  {/* Mock Body */}
                  <div className="pb-mock-body">
                    {/* Hero Card */}
                    <div
                      className="pb-mock-hero"
                      style={{
                        background: previewLight
                          ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(52, 211, 153, 0.08))'
                          : 'linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(52, 211, 153, 0.1))',
                        borderColor: 'rgba(16, 185, 129, 0.3)',
                      }}
                    >
                      <div className="pb-mock-hero-eyebrow">Good morning</div>
                      <div className="pb-mock-hero-title">Tenant Account</div>
                      {form.welcomeMessage && (
                        <div className="pb-mock-hero-msg">{form.welcomeMessage}</div>
                      )}
                      {form.showOnlinePayment !== false && (
                        <div style={{ marginTop: 8 }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '3px 9px',
                              borderRadius: 6,
                              backgroundColor: '#10b981',
                              color: '#ffffff',
                              fontSize: '0.68rem',
                              fontWeight: 600,
                            }}
                          >
                            Upload Payment Slip
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Nav Grid */}
                    <div className="pb-mock-nav">
                      {previewNavItems.map((item) => (
                        <div
                          key={item.label}
                          className="pb-mock-nav-item"
                          style={
                            item.active
                              ? {
                                  backgroundColor: 'rgba(16, 185, 129, 0.14)',
                                  borderColor: 'rgba(16, 185, 129, 0.38)',
                                  color: '#10b981',
                                  fontWeight: 600,
                                }
                              : undefined
                          }
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </div>
                      ))}
                    </div>

                    {/* Support Footer */}
                    {(form.supportEmail || form.supportPhone) && (
                      <div className="pb-mock-support">
                        {form.supportPhone && (
                          <div className="pb-mock-support-row">
                            <Phone size={11} style={{ color: '#10b981' }} />
                            <span>{form.supportPhone}</span>
                          </div>
                        )}
                        {form.supportEmail && (
                          <div className="pb-mock-support-row">
                            <Mail size={11} style={{ color: '#10b981' }} />
                            <span>{form.supportEmail}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </aside>
          </div>
        )}
      </section>
    </>
  );
}
