import { useState, useEffect, type ReactNode } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  useGetPropertiesQuery, useDeletePropertyMutation, useGetPropertyStatsQuery,
  useUpdatePropertyMutation, useGetPropertyTypesQuery,
  useGetPhotosQuery, useUploadPhotosMutation, useDeletePhotoMutation,
} from '../../../store/api/propertiesApi';
import type { PropertyListItem } from '../../../store/api/propertiesApi';
import { useGetBranchesQuery } from '../../../store/api/organizationApi';
import { useAppSelector, useAppDispatch } from '../../../store';
import { setListView, setListFilter } from '../../../store/slices/propertiesSlice';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  LayoutGrid,
  List,
  Search,
  X,
  MapPin,
  Building2,
  Wrench,
  MoreVertical,
  Trash2,
  Eye,
  BarChart2,
  Home,
  Edit3,
  Upload,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { ISO_CURRENCY_LIST } from '../../../constants/currencies';
import { isValidCurrencyOverridePasscode } from '../../../utils/passcode';
import './PropertiesPage.css';


const PROPERTY_COLUMNS: TableColumnDef[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' },
  { key: 'units', label: 'Units' },
  { key: 'city', label: 'City' },
];
type PropColKey = 'name' | 'type' | 'status' | 'units' | 'city';

const STATUS_COLORS: Record<string, string> = {
  active: '#2ecc71',
  under_renovation: '#f39c12',
  decommissioned: '#e74c3c',
};

/** Returns bar colour + gradient based on occupancy % thresholds */
function occupancyColor(rate: number): { color: string; gradient: string; glow: string } {
  if (rate >= 90) return {
    color: '#2ecc71',
    gradient: 'linear-gradient(90deg, #27ae60, #2ecc71)',
    glow: 'rgba(46,204,113,.25)',
  };
  if (rate >= 70) return {
    color: '#f39c12',
    gradient: 'linear-gradient(90deg, #e67e22, #f1c40f)',
    glow: 'rgba(243,156,18,.25)',
  };
  if (rate >= 40) return {
    color: '#e74c3c',
    gradient: 'linear-gradient(90deg, #e74c3c, #f39c12)',
    glow: 'rgba(231,76,60,.2)',
  };
  return {
    color: '#e74c3c',
    gradient: 'linear-gradient(90deg, #c0392b, #e74c3c)',
    glow: 'rgba(231,76,60,.3)',
  };
}

const TYPE_ICONS: Record<string, ReactNode> = {
  residential: <Home size={14} />,
  commercial: <Building2 size={14} />,
  retail: <BarChart2 size={14} />,
  mixed_use: <Building2 size={14} />,
  industrial: <Wrench size={14} />,
  hospitality: <Building2 size={14} />,
  warehouse: <Building2 size={14} />,
};

const TIMEZONES  = ['UTC','America/New_York','America/Chicago','America/Los_Angeles','Europe/London','Europe/Paris','Asia/Singapore','Asia/Tokyo','Asia/Bangkok','Asia/Yangon','Asia/Dubai','Australia/Sydney'];
const COUNTRIES  = ['US','SG','GB','TH','MM','JP','AE','AU','DE','FR','IN','CN'];
const SQM_TO_SQFT = 10.7639;

interface EditForm {
  name: string; code: string; propertyType: string; legalName: string;
  registrationNo: string; description: string;
  addressLine1: string; addressLine2: string; city: string; state: string;
  postalCode: string; country: string; geoLat: string; geoLng: string; branchId: string;
  yearBuilt: string; totalFloors: string; totalAreaSqm: string; totalAreaSqft: string;
  billingCycle: string; billingDay: string; currency: string; timezone: string;
}

function buildEditForm(p: PropertyListItem): EditForm {
  const pd = p as any; // PropertyListItem + extra detail fields
  return {
    name:           p.name || '',
    code:           p.code || '',
    propertyType:   p.propertyType || '',
    legalName:      pd.legalName || '',
    registrationNo: pd.registrationNo || '',
    description:    pd.description || '',
    addressLine1:   pd.addressLine1 || '',
    addressLine2:   pd.addressLine2 || '',
    city:           p.city || '',
    state:          pd.state || '',
    postalCode:     pd.postalCode || '',
    country:        p.country || '',
    geoLat:         p.geoLat != null ? String(p.geoLat) : '',
    geoLng:         p.geoLng != null ? String(p.geoLng) : '',
    branchId:       pd.branchId || pd.branch?.id || '',
    yearBuilt:      pd.yearBuilt != null ? String(pd.yearBuilt) : '',
    totalFloors:    p.totalFloors != null ? String(p.totalFloors) : '',
    totalAreaSqm:   pd.totalAreaSqm != null ? String(pd.totalAreaSqm) : '',
    totalAreaSqft:  pd.totalAreaSqft != null ? String(pd.totalAreaSqft) : '',
    billingCycle:   pd.billingCycle || 'monthly',
    billingDay:     pd.billingDay != null ? String(pd.billingDay) : '1',
    currency:       pd.currency || 'USD',
    timezone:       pd.timezone || 'UTC',
  };
}

// ─── Edit Drawer ──────────────────────────────
function EditDrawer({ property, onClose }: { property: PropertyListItem; onClose: () => void }) {
  const [form, setForm] = useState<EditForm>(() => buildEditForm(property));
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const [updateProperty, { isLoading }] = useUpdatePropertyMutation();
  const { data: typesData } = useGetPropertyTypesQuery();
  const { data: branchesData } = useGetBranchesQuery();
  const { data: statsData } = useGetPropertyStatsQuery(property.id);
  const hasActiveLease = (statsData?.data?.activeLeases ?? 0) > 0;
  const types    = typesData?.data || [];
  const branches = branchesData?.data || [];

  const nameError = hasAttemptedSave && !form.name.trim() ? 'Property name is required' : '';
  const typeError = hasAttemptedSave && !form.propertyType ? 'Property type is required' : '';

  // Currency is locked after creation; double-clicking it either explains why
  // (active lease) or lets an admin unlock editing with today's passcode.
  const [currencyModal, setCurrencyModal] = useState<'blocked' | 'password' | null>(null);
  const [currencyUnlocked, setCurrencyUnlocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState('');
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
  const [currencySearch, setCurrencySearch] = useState('');

  const handleCurrencyDoubleClick = () => {
    if (currencyUnlocked) return;
    setPasscodeInput('');
    setPasscodeError('');
    setCurrencyModal(hasActiveLease ? 'blocked' : 'password');
  };

  const handlePasscodeSubmit = () => {
    if (isValidCurrencyOverridePasscode(passcodeInput)) {
      setCurrencyUnlocked(true);
      setCurrencyModal(null);
      setCurrencySearch('');
      setShowCurrencyPicker(true);
    } else {
      setPasscodeError('Incorrect passcode');
    }
  };

  // Photos
  const { data: photosData } = useGetPhotosQuery(property.id);
  const photos = photosData?.data || [];
  const [uploadPhotos, { isLoading: uploading }] = useUploadPhotosMutation();
  const [deletePhoto] = useDeletePhotoMutation();

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fd = new FormData();
    Array.from(files).forEach(f => fd.append('photos', f));
    try {
      await uploadPhotos({ propertyId: property.id, formData: fd }).unwrap();
      toast.success('Photos uploaded');
    } catch {
      toast.error('Failed to upload photos');
    }
    e.target.value = '';
  };

  const handleDeletePhoto = async (photoId: string) => {
    try { await deletePhoto({ propertyId: property.id, photoId }).unwrap(); }
    catch { toast.error('Failed to delete photo'); }
  };

  const set = (k: keyof EditForm, v: string) => setForm(f => ({ ...f, [k]: v }));
  const setArea = (v: string) => setForm(f => ({
    ...f, totalAreaSqm: v, totalAreaSqft: v ? (Number(v) * SQM_TO_SQFT).toFixed(2) : '',
  }));
  const setAreaSqft = (v: string) => setForm(f => ({
    ...f, totalAreaSqft: v, totalAreaSqm: v ? (Number(v) / SQM_TO_SQFT).toFixed(2) : '',
  }));

  const handleSave = async () => {
    setHasAttemptedSave(true);
    if (!form.name.trim() || !form.propertyType) return;
    const day = Number(form.billingDay);
    if (isNaN(day) || day < 1 || day > 28) { toast.error('Billing day must be between 1 and 28'); return; }
    try {
      await updateProperty({
        id: property.id,
        data: {
          name:           form.name.trim(),
          code:           form.code.trim()          || undefined,
          propertyType:   form.propertyType,
          legalName:      form.legalName.trim()     || undefined,
          registrationNo: form.registrationNo.trim()|| undefined,
          description:    form.description.trim()   || undefined,
          addressLine1:   form.addressLine1.trim()  || undefined,
          addressLine2:   form.addressLine2.trim()  || undefined,
          city:           form.city.trim()          || undefined,
          state:          form.state.trim()         || undefined,
          postalCode:     form.postalCode.trim()    || undefined,
          country:        form.country              || undefined,
          geoLat:         form.geoLat  ? Number(form.geoLat)  : undefined,
          geoLng:         form.geoLng  ? Number(form.geoLng)  : undefined,
          branchId:       form.branchId             || undefined,
          yearBuilt:      form.yearBuilt   ? Number(form.yearBuilt)   : undefined,
          totalFloors:    form.totalFloors ? Number(form.totalFloors) : undefined,
          totalAreaSqm:   form.totalAreaSqm  ? Number(form.totalAreaSqm)  : undefined,
          totalAreaSqft:  form.totalAreaSqft ? Number(form.totalAreaSqft) : undefined,
          billingCycle:   form.billingCycle,
          billingDay:     day,
          currency:       form.currency,
          timezone:       form.timezone,
        },
      }).unwrap();
      toast.success(`"${form.name}" updated`);
      onClose();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to update property');
    }
  };

  return (
    <div className="edit-drawer-overlay">
      <div className="edit-drawer">
        {/* Header */}
        <div className="edit-drawer-header">
          <div className="edit-drawer-title">
            <Edit3 size={18} />
            <span>Edit Property</span>
          </div>
          <button className="edit-drawer-close" onClick={onClose}><X size={18} /></button>
        </div>

        {/* Scrollable body */}
        <div className="edit-drawer-body">

          {/* ── Basic Info ── */}
          <div className="edit-section">
            <div className="edit-section-title">Basic Information</div>
            <div className="edit-grid">
              <div className="edit-field full">
                <label>Property Name *</label>
                <input
                  className={nameError ? 'input-error' : ''}
                  value={form.name}
                  onChange={e => set('name', e.target.value)}
                  placeholder="e.g. Marina Bay Residences"
                />
                {nameError && <span className="field-error-text">{nameError}</span>}
              </div>
              <div className="edit-field">
                <label>Code</label>
                <input value={form.code} onChange={e => set('code', e.target.value)} placeholder="e.g. MBR-001" />
              </div>
              <div className="edit-field">
                <label>Property Type *</label>
                <select
                  className={typeError ? 'input-error' : ''}
                  value={form.propertyType}
                  onChange={e => set('propertyType', e.target.value)}
                >
                  <option value="">Select type…</option>
                  {types.length > 0
                    ? types.map(t => <option key={t.id} value={t.code}>{t.name}</option>)
                    : ['residential','commercial','mixed_use','industrial','retail','hospitality','warehouse'].map(t =>
                        <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select>
                {typeError && <span className="field-error-text">{typeError}</span>}
              </div>
              <div className="edit-field">
                <label>Legal Name</label>
                <input value={form.legalName} onChange={e => set('legalName', e.target.value)} placeholder="Official legal name" />
              </div>
              <div className="edit-field">
                <label>Registration No.</label>
                <input value={form.registrationNo} onChange={e => set('registrationNo', e.target.value)} placeholder="e.g. BCA-2024-12345" />
              </div>
              <div className="edit-field full">
                <label>Description</label>
                <textarea rows={2} value={form.description} onChange={e => set('description', e.target.value)} placeholder="Brief description…" />
              </div>
            </div>
          </div>

          {/* ── Address ── */}
          <div className="edit-section">
            <div className="edit-section-title"><MapPin size={13} /> Address &amp; Location</div>
            <div className="edit-grid">
              <div className="edit-field full">
                <label>Address Line 1</label>
                <input value={form.addressLine1} onChange={e => set('addressLine1', e.target.value)} placeholder="Street address" />
              </div>
              <div className="edit-field full">
                <label>Address Line 2</label>
                <input value={form.addressLine2} onChange={e => set('addressLine2', e.target.value)} placeholder="Floor, unit, block" />
              </div>
              <div className="edit-field">
                <label>City</label>
                <input value={form.city} onChange={e => set('city', e.target.value)} placeholder="e.g. Singapore" />
              </div>
              <div className="edit-field">
                <label>State / Province</label>
                <input value={form.state} onChange={e => set('state', e.target.value)} placeholder="e.g. Central Region" />
              </div>
              <div className="edit-field">
                <label>Postal Code</label>
                <input value={form.postalCode} onChange={e => set('postalCode', e.target.value)} placeholder="e.g. 018956" />
              </div>
              <div className="edit-field">
                <label>Country</label>
                <select value={form.country} onChange={e => set('country', e.target.value)}>
                  <option value="">Select country…</option>
                  {COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="edit-field">
                <label>Branch</label>
                <select value={form.branchId} onChange={e => set('branchId', e.target.value)}>
                  <option value="">No Branch</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="edit-field">
                <label>Latitude</label>
                <input type="number" step="any" value={form.geoLat} onChange={e => set('geoLat', e.target.value)} placeholder="e.g. 1.2839" />
              </div>
              <div className="edit-field">
                <label>Longitude</label>
                <input type="number" step="any" value={form.geoLng} onChange={e => set('geoLng', e.target.value)} placeholder="e.g. 103.8607" />
              </div>
            </div>
          </div>

          {/* ── Property Details ── */}
          <div className="edit-section">
            <div className="edit-section-title"><Building2 size={13} /> Property Details</div>
            <div className="edit-grid">
              <div className="edit-field">
                <label>Year Built</label>
                <input
                  type="number"
                  min={1800}
                  max={new Date().getFullYear() + 5}
                  value={form.yearBuilt}
                  onChange={e => set('yearBuilt', e.target.value)}
                  placeholder="e.g. 2018"
                />
                {form.yearBuilt !== '' && Number(form.yearBuilt) < 1800 && (
                  <span style={{ color: 'var(--danger, #ef4444)', fontSize: '0.75rem', marginTop: 4, display: 'block' }}>
                    Year Built cannot be before 1800.
                  </span>
                )}
                {form.yearBuilt !== '' && Number(form.yearBuilt) > new Date().getFullYear() + 5 && (
                  <span style={{ color: 'var(--danger, #ef4444)', fontSize: '0.75rem', marginTop: 4, display: 'block' }}>
                    Year Built cannot exceed {new Date().getFullYear() + 5}.
                  </span>
                )}
              </div>
              <div className="edit-field">
                <label>Total Floors</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.totalFloors}
                  onChange={e => set('totalFloors', e.target.value)}
                  placeholder="e.g. 32"
                />
                {form.totalFloors !== '' && Number(form.totalFloors) > 100 && (
                  <span style={{ color: 'var(--danger, #ef4444)', fontSize: '0.75rem', marginTop: 4, display: 'block' }}>
                    Maximum allowed is 100 floors.
                  </span>
                )}
              </div>
              <div className="edit-field">
                <label>Total Area (sqm)</label>
                <input type="number" min={0} value={form.totalAreaSqm} onChange={e => setArea(e.target.value)} placeholder="e.g. 12500" />
              </div>
              <div className="edit-field">
                <label>Total Area (sqft)</label>
                <input type="number" min={0} value={form.totalAreaSqft} onChange={e => setAreaSqft(e.target.value)} placeholder="e.g. 134549" />
              </div>
            </div>
          </div>

          {/* ── Billing ── */}
          <div className="edit-section">
            <div className="edit-section-title">Billing &amp; Financial</div>
            <div className="edit-grid">
              <div className="edit-field" onDoubleClick={handleCurrencyDoubleClick} style={{ position: 'relative' }}>
                <label>Currency</label>
                <button
                  type="button"
                  className={`cp-currency-btn${!currencyUnlocked ? ' cp-currency-btn--locked' : ''}`}
                  onClick={() => {
                    if (!currencyUnlocked) return;
                    setCurrencySearch(''); setShowCurrencyPicker(true);
                  }}
                  onDoubleClick={e => { e.stopPropagation(); handleCurrencyDoubleClick(); }}
                  title={currencyUnlocked ? 'Click to change currency' : 'Currency locked — double-click to override'}
                >
                  <span className="cp-currency-code">{form.currency || '—'}</span>
                  {currencyUnlocked
                    ? <Search size={14} className="cp-currency-search-icon" />
                    : <span className="cp-currency-lock-icon">🔒</span>
                  }
                </button>
              </div>
              <div className="edit-field">
                <label>Billing Cycle</label>
                <select value={form.billingCycle} onChange={e => set('billingCycle', e.target.value)}>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="semi_annual">Semi-Annual</option>
                  <option value="tri_quarterly">Tri-Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
              <div className="edit-field">
                <label>Billing Day (1–28)</label>
                <input type="number" min={1} max={28} value={form.billingDay} onChange={e => set('billingDay', e.target.value)} />
              </div>
              <div className="edit-field">
                <label>Timezone</label>
                <select value={form.timezone} onChange={e => set('timezone', e.target.value)}>
                  {TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* ── Images ── */}
          <div className="edit-section">
            <div className="edit-section-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Images</span>
              <label className="btn-upload-photo" style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px', borderRadius: 6, background: 'var(--accent)', color: '#fff', fontWeight: 500 }}>
                <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload Photos'}
                <input type="file" accept="image/*" multiple hidden onChange={handleUpload} disabled={uploading} />
              </label>
            </div>
            {photos.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '8px 0' }}>No photos yet. Upload some above.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 8 }}>
                {photos.map((photo: any) => (
                  <div key={photo.id} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', aspectRatio: '4/3', background: 'var(--bg-tertiary)' }}>
                    <img
                      src={photo.url}
                      alt={photo.caption || ''}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    <div style={{ position: 'absolute', bottom: 0, insetInline: 0, padding: '4px 6px', background: 'rgba(0,0,0,0.5)' }}>
                      <button
                        title="Delete photo"
                        onClick={() => handleDeletePhoto(photo.id)}
                        style={{ width: '100%', fontSize: 11, padding: '2px 0', borderRadius: 4, border: 'none', background: 'rgba(231,76,60,0.85)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}
                      >
                        <Trash2 size={10} /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="edit-drawer-footer">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <PermissionGuard permission="properties.update">
            <button className="btn-primary" onClick={handleSave} disabled={isLoading}>{isLoading ? 'Saving…' : 'Save Changes'}</button>
          </PermissionGuard>
        </div>
      </div>

      {/* Currency double-click modal */}
      {currencyModal && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Currency Locked</h2>
              <button type="button" className="btn-icon" onClick={() => setCurrencyModal(null)}>✕</button>
            </div>
            <div className="modal-body">
              {currencyModal === 'blocked' ? (
                <p style={{ margin: 0 }}>
                  This property has an active lease, so its currency cannot be changed.
                  Units, leases, and invoices are already priced in {form.currency}.
                </p>
              ) : (
                <>
                  <p style={{ margin: '0 0 10px' }}>
                    This property has no active lease. Enter the override passcode to unlock currency editing.
                  </p>
                  <input
                    type="password"
                    value={passcodeInput}
                    onChange={e => { setPasscodeInput(e.target.value); setPasscodeError(''); }}
                    onKeyDown={e => { if (e.key === 'Enter') handlePasscodeSubmit(); }}
                    placeholder="Enter passcode"
                    autoFocus
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid var(--border)', boxSizing: 'border-box' }}
                  />
                  {passcodeError && <p style={{ color: '#e74c3c', fontSize: 12, margin: '6px 0 0' }}>{passcodeError}</p>}
                </>
              )}
              <div className="modal-actions" style={{ gap: 12 }}>
                <button type="button" className="btn" onClick={() => setCurrencyModal(null)}>
                  {currencyModal === 'blocked' ? 'Close' : 'Cancel'}
                </button>
                {currencyModal === 'password' && (
                  <button type="button" className="btn btn-primary" onClick={handlePasscodeSubmit}>Unlock</button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ISO Currency Picker Modal */}
      {showCurrencyPicker && (
        <div className="cp-iso-overlay">
          <div className="cp-iso-modal" onClick={e => e.stopPropagation()}>
            <div className="cp-iso-header">
              <span className="cp-iso-title">Select Currency</span>
              <button type="button" className="cp-iso-close" onClick={() => setShowCurrencyPicker(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="cp-iso-search-wrap">
              <Search size={14} className="cp-iso-search-icon" />
              <input
                autoFocus
                type="text"
                className="cp-iso-search"
                placeholder="Search country, currency or code…"
                value={currencySearch}
                onChange={e => setCurrencySearch(e.target.value)}
              />
              {currencySearch && (
                <button type="button" className="cp-iso-search-clear" onClick={() => setCurrencySearch('')}>
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="cp-iso-table-wrap">
              <table className="cp-iso-table">
                <thead>
                  <tr>
                    <th>Country / Region</th>
                    <th>Currency</th>
                    <th>ISO Code</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const q = currencySearch.toLowerCase();
                    const filtered = ISO_CURRENCY_LIST.filter(c =>
                      !q || c.country.toLowerCase().includes(q) ||
                      c.name.toLowerCase().includes(q) ||
                      c.code.toLowerCase().includes(q)
                    );
                    if (filtered.length === 0) return (
                      <tr><td colSpan={3} className="cp-iso-empty">No currencies match "{currencySearch}"</td></tr>
                    );
                    return filtered.map(c => (
                      <tr
                        key={c.code}
                        className={`cp-iso-row${form.currency === c.code ? ' cp-iso-row--selected' : ''}`}
                        onClick={() => { set('currency', c.code); setShowCurrencyPicker(false); }}
                      >
                        <td className="cp-iso-cell-country">{c.country}</td>
                        <td className="cp-iso-cell-name">{c.name}</td>
                        <td><span className="cp-iso-code-badge">{c.code}</span></td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const PROPERTY_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'under_renovation', label: 'Under Renovation' },
      { value: 'decommissioned', label: 'Decommissioned' },
    ],
  },
  {
    key: 'propertyType',
    label: 'Type',
    options: [
      { value: 'residential', label: 'Residential' },
      { value: 'commercial', label: 'Commercial' },
      { value: 'retail', label: 'Retail' },
      { value: 'mixed_use', label: 'Mixed-Use' },
      { value: 'industrial', label: 'Industrial' },
      { value: 'hospitality', label: 'Hospitality' },
      { value: 'warehouse', label: 'Warehouse' },
    ],
  },
];

// ─── Main Page ────────────────────────────────
export default function PropertiesPage() {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { listView, listFilters } = useAppSelector((s) => s.properties);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [sortState, setSortState] = useState<SortState<'name' | 'propertyType' | 'units' | 'city'> | null>(null);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [editingProperty, setEditingProperty] = useState<PropertyListItem | null>(null);

  const handleToggleSort = (field: 'name' | 'propertyType' | 'units' | 'city') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  // When the sidebar's Active Property is a specific property (not "All Properties"),
  // the list narrows to just that one property instead of the full portfolio.
  const activePropertyFilter = useSelectedPropertyFilter();

  // Reset pagination whenever the sidebar's Active Property or view/pageSize changes.
  useEffect(() => { setPage(1); }, [activePropertyFilter, listView, pageSize]);

  const { data, isLoading } = useGetPropertiesQuery({
    search: listFilters.search || undefined,
    status: listFilters.status || undefined,
    propertyType: listFilters.propertyType || undefined,
    regionId: listFilters.regionId || undefined,
    page: activePropertyFilter ? 1 : page,
    limit: activePropertyFilter ? 100 : (listView === 'list' ? pageSize : 12),
    ...(sortState ? { sort: sortState.field, order: sortState.order } : {}),
  });

  const [deleteProperty] = useDeletePropertyMutation();
  const confirmDialog = useConfirm();
  const allProperties = data?.data || [];
  const properties = activePropertyFilter
    ? allProperties.filter((p) => p.id === activePropertyFilter)
    : allProperties;
  const meta = activePropertyFilter
    ? { ...(data?.meta ?? { total: 0, page: 1, limit: 100, totalPages: 1 }), total: properties.length, totalPages: 1 }
    : data?.meta;

  const handleDelete = async (id: string, name: string) => {
    if (!(await confirmDialog(`Delete "${name}"? This cannot be undone.`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteProperty(id).unwrap();
      toast.success(`"${name}" deleted`);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to delete');
    }
  };

  const tableSettings = useTableSettings('properties.list', PROPERTY_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as PropColKey[];

  return (
    <div className="properties-page">
      <div className="properties-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Building2 size={22} />
          </div>
          <div>
            <h1>Properties</h1>
            <p>
              {isLoading
                ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
                : `${meta?.total ?? 0} total`}
            </p>
          </div>
        </div>
        <div className="header-actions pms-action-bar">
          <div className="view-toggle">
            <button type="button" className={listView === 'grid' ? 'active' : ''} onClick={() => dispatch(setListView('grid'))}><LayoutGrid size={16} /></button>
            <button type="button" className={listView === 'list' ? 'active' : ''} onClick={() => dispatch(setListView('list'))}><List size={16} /></button>
          </div>
          <PermissionGuard permission="properties.create">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => navigate('/admin/properties/create')}>New</button>
          </PermissionGuard>
          {listView === 'list' && <TableSettingsButton settings={tableSettings} />}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>Close</button>
        </div>
      </div>

      <div className="properties-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <SearchInput
            value={listFilters.search}
            onChange={(val) => { dispatch(setListFilter({ search: val })); setPage(1); }}
          />
          <AddFilterBar
            fields={PROPERTY_FILTER_FIELDS}
            values={{
              status: listFilters.status || '',
              propertyType: listFilters.propertyType || '',
            }}
            onChange={(key, value) => {
              if (key === 'status') dispatch(setListFilter({ status: value || null }));
              else if (key === 'propertyType') dispatch(setListFilter({ propertyType: value || null }));
              setPage(1);
            }}
            onClearAll={() => {
              dispatch(setListFilter({ status: null, propertyType: null }));
              setPage(1);
            }}
          />
        </div>
      </div>

      {isLoading ? (
        <div className={listView === 'grid' ? 'property-grid' : 'property-list'}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="property-skeleton" />)}
        </div>
      ) : properties.length === 0 ? (
        <div className="empty-state">
          <Building2 size={48} />
          <h3>No properties found</h3>
          <p>Add your first property to get started</p>
          <PermissionGuard permission="properties.create">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => navigate('/admin/properties/create')}>New</button>
          </PermissionGuard>
        </div>
      ) : listView === 'grid' ? (
        <div className="property-grid">
          {properties.map((p) => (
            <PropertyCard
              key={p.id} property={p}
              menuOpen={menuOpen === p.id}
              onMenuOpen={() => setMenuOpen(menuOpen === p.id ? null : p.id)}
              onView={() => navigate(`/admin/properties/${p.id}`)}
              onEdit={() => { setMenuOpen(null); setEditingProperty(p); }}
              onDelete={() => handleDelete(p.id, p.name)}
            />
          ))}
        </div>
      ) : (
        <div className="properties-list-container" style={{ padding: '20px 28px' }}>
          <div className="properties-table-wrap positions-table-wrap billing-table-wrap">
            <TableScrollWrapper className="properties-table-scroll positions-table-scroll">
              <table className="audit-table billing-table positions-table properties-table" id="properties-table">
                <thead>
                  <tr>
                    {visibleCols.map((col, idx) => {
                      if (col === 'name') {
                        return (
                          <th
                            key={col}
                            style={{ minWidth: 240, paddingLeft: idx === 0 ? 32 : undefined }}
                            aria-sort={getAriaSort(sortState?.field === 'name' ? sortState.order : null)}
                          >
                            <SortHeaderButton
                              label="Name"
                              order={sortState?.field === 'name' ? sortState.order : null}
                              onClick={() => handleToggleSort('name')}
                            />
                          </th>
                        );
                      }
                      if (col === 'type') {
                        return (
                          <th
                            key={col}
                            style={{ minWidth: 150 }}
                            aria-sort={getAriaSort(sortState?.field === 'propertyType' ? sortState.order : null)}
                          >
                            <SortHeaderButton
                              label="Type"
                              order={sortState?.field === 'propertyType' ? sortState.order : null}
                              onClick={() => handleToggleSort('propertyType')}
                            />
                          </th>
                        );
                      }
                      if (col === 'status') return <th key={col} style={{ width: 150 }}>Status</th>;
                      if (col === 'units') {
                        return (
                          <th
                            key={col}
                            style={{ width: 100 }}
                            aria-sort={getAriaSort(sortState?.field === 'units' ? sortState.order : null)}
                          >
                            <SortHeaderButton
                              label="Units"
                              order={sortState?.field === 'units' ? sortState.order : null}
                              onClick={() => handleToggleSort('units')}
                              kind="number"
                            />
                          </th>
                        );
                      }
                      return (
                        <th
                          key={col}
                          style={{ minWidth: 140 }}
                          aria-sort={getAriaSort(sortState?.field === 'city' ? sortState.order : null)}
                        >
                          <SortHeaderButton
                            label="City"
                            order={sortState?.field === 'city' ? sortState.order : null}
                            onClick={() => handleToggleSort('city')}
                          />
                        </th>
                      );
                    })}
                    <th style={{ width: 110, textAlign: 'center' }}></th>
                  </tr>
                </thead>
                <tbody>
                  {properties.map((p) => (
                    <PropertyRow
                      key={p.id}
                      property={p}
                      visibleCols={visibleCols}
                      onView={() => navigate(`/admin/properties/${p.id}`)}
                      onEdit={() => setEditingProperty(p)}
                      onDelete={() => handleDelete(p.id, p.name)}
                    />
                  ))}
                </tbody>
              </table>
            </TableScrollWrapper>

            {meta && meta.total > 25 && (
              <div className="properties-pagination positions-pagination billing-pagination">
                <div className="pagination-left">
                  <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
                </div>

                <div className="page-btns">
                  <button
                    disabled={page <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="page-num-display">
                    Page {page} of {meta.totalPages}
                  </span>
                  <button
                    disabled={page >= meta.totalPages}
                    onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))}
                    title="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {listView === 'grid' && meta && meta.totalPages > 1 && (
        <div className="pagination">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</button>
          <span>{page} / {meta.totalPages}</span>
          <button disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}

      {/* Edit Drawer */}
      {editingProperty && (
        <EditDrawer
          property={editingProperty}
          onClose={() => setEditingProperty(null)}
        />
      )}
    </div>
  );
}

// ─── Property Card ────────────────────────────
function PropertyCard({ property: p, menuOpen, onMenuOpen, onView, onEdit, onDelete }: {
  property: PropertyListItem; menuOpen: boolean;
  onMenuOpen: () => void; onView: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const { data: statsData } = useGetPropertyStatsQuery(p.id);
  const stats = statsData?.data;
  const rate  = stats?.occupancyRate ?? 0;
  const occupied = stats?.occupiedUnits ?? 0;
  const total    = stats?.totalUnits ?? p.totalUnits;
  const barStyle = occupancyColor(rate);

  return (
    <div className="property-card" onClick={onView}>
      <div className="card-image">
        {p.coverImageUrl
          ? <img src={p.coverImageUrl} alt={p.name} loading="lazy" />
          : <div className="image-placeholder"><Building2 size={40} /></div>}
        <div className="status-badge" style={{ '--status-color': STATUS_COLORS[p.status] } as any}>
          <span className="status-dot" />{p.status.replace(/_/g, ' ')}
        </div>
        <button className="card-menu-btn" onClick={(e) => { e.stopPropagation(); onMenuOpen(); }}><MoreVertical size={16} /></button>
        {menuOpen && (
          <div className="card-menu" onClick={(e) => e.stopPropagation()}>
            <button onClick={onView}><Eye size={14} /> View Details</button>
            <PermissionGuard permission="properties.update">
              <button onClick={onEdit}><Edit3 size={14} /> Edit</button>
            </PermissionGuard>
            <PermissionGuard permission="properties.delete">
              <button onClick={onDelete} className="danger"><Trash2 size={14} /> Delete</button>
            </PermissionGuard>
          </div>
        )}
      </div>
      <div className="card-content">
        <div className="card-type-row">
          {TYPE_ICONS[p.propertyType] || <Building2 size={14} />}
          <span>{p.propertyType.replace(/_/g, ' ')}</span>
        </div>
        <h3 className="card-name">
          <Link to={`/admin/properties/${p.id}`} className="user-name-link" onClick={(e) => e.stopPropagation()}>
            {p.name}
          </Link>
        </h3>
        {p.code && <span className="card-code">{p.code}</span>}
        {(p.city || p.country) && (
          <div className="card-location"><MapPin size={12} /><span>{[p.city, p.country].filter(Boolean).join(', ')}</span></div>
        )}
        <div
          className="occupancy-bar"
          title={total > 0 ? `${occupied} / ${total} units occupied` : `${total} units`}
        >
          <div
            className="bar-fill"
            style={{
              width: `${rate}%`,
              background: barStyle.gradient,
              boxShadow: rate > 0 ? `0 0 8px ${barStyle.glow}` : 'none',
            }}
          />
        </div>
        <div className="card-stats">
          <span>{occupied}/{total} units</span>
          <span className="occupancy-pct" style={{ color: total > 0 ? barStyle.color : undefined }}>
            {rate}% occupied
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── Property Row (List view Table Row) ───────
function PropertyRow({ property: p, visibleCols, onView, onEdit, onDelete }: {
  property: PropertyListItem; visibleCols: PropColKey[]; onView: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const statusClass =
    p.status === 'active'
      ? 'active'
      : p.status === 'under_renovation'
        ? 'pending'
        : 'inactive';

  return (
    <tr className="table-row-clickable" onClick={onView}>
      {visibleCols.map((col) => {
        if (col === 'name') {
          return (
            <td key={col}>
              <div className="row-name">
                <div className="row-avatar" style={{ width: 30, height: 30, borderRadius: 7 }}>
                  {p.coverImageUrl ? <img src={p.coverImageUrl} alt={p.name} /> : <Building2 size={15} />}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Link to={`/admin/properties/${p.id}`} className="name user-name-link" onClick={(e) => e.stopPropagation()}>
                    {p.name}
                  </Link>
                  {p.code && (
                    <span className="role-chip" style={{ fontSize: 11, padding: '1px 7px' }}>
                      {p.code}
                    </span>
                  )}
                </div>
              </div>
            </td>
          );
        }
        if (col === 'type') {
          return (
            <td key={col}>
              <span className="row-type" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                {TYPE_ICONS[p.propertyType] || <Building2 size={13} />}
                {p.propertyType.replace(/_/g, ' ')}
              </span>
            </td>
          );
        }
        if (col === 'status') {
          return (
            <td key={col}>
              <span className={`status-badge ${statusClass}`} style={{ textTransform: 'capitalize' }}>
                {p.status.replace(/_/g, ' ')}
              </span>
            </td>
          );
        }
        if (col === 'units') return <td key={col} style={{ fontWeight: 600 }}>{p.totalUnits}</td>;
        return <td key={col} className="text-secondary">{p.city || '—'}</td>;
      })}
      <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
        <div className="row-actions" style={{ justifyContent: 'center' }}>
          <button title="View" onClick={onView}><Eye size={14} /></button>
          <PermissionGuard permission="properties.update">
            <button title="Edit" onClick={onEdit}><Edit3 size={14} /></button>
          </PermissionGuard>
          <PermissionGuard permission="properties.delete">
            <button title="Delete" onClick={onDelete} className="danger"><Trash2 size={14} /></button>
          </PermissionGuard>
        </div>
      </td>
    </tr>
  );
}

