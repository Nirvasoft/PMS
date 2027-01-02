import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  useGetPropertyQuery, useGetStatusHistoryQuery,
  useUpdatePropertyStatusMutation, useGetPhotosQuery,
  useGetFacilitiesQuery, useGetContactsQuery,
  useSetCoverPhotoMutation, useDeletePhotoMutation,
  useAddFacilityMutation, useRemoveFacilityMutation,
  useAddContactMutation, useRemoveContactMutation, useUpdateContactMutation,
  useGetFacilityTypesQuery, useUploadPhotosMutation,
  useUpdatePropertyMutation, useReorderPhotosMutation,
} from '../../../store/api/propertiesApi';
import { useGetUnitStatsQuery } from '../../../store/api/unitsApi';
import { useGetDocumentsQuery } from '../../../store/api/documentsApi';
import UnitsTab from './UnitsTab';
import FloorSetupTab from './FloorSetupTab';
import RentalRateSetupTab from './RentalRateSetupTab';
import ChargesRateUpdateTab from './ChargesRateUpdateTab';
import {
  Building2, MapPin, Users, Phone, Mail,
  Globe, Star, Trash2, Plus, CheckCircle,
  AlertCircle, Wrench, ChevronRight, ChevronLeft, X, Camera, Edit3, GripVertical,
  Waves, Dumbbell, Flame, TreePine, Lock, Zap, Car, Coffee, FileText, DollarSign, Briefcase,
  Wifi, Shield, ArrowUp, ShoppingBag, UtensilsCrossed, MonitorSmartphone,
  Smartphone, MessageCircle, MessageSquare, Send, MoreHorizontal, ChevronDown, Check, type LucideIcon,
} from 'lucide-react';
import {
  CONTACT_CHANNEL_OPTIONS, channelOption, contactChannelsOf, validateChannelEntry,
  type ContactChannelType,
} from '../../../utils/contactChannels';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { CURRENCIES } from '../../../constants/currencies';
import { useAppDispatch, useAppSelector } from '../../../store';
import { setSelectedProperty } from '../../../store/slices/propertiesSlice';
import { ALL_PROPERTIES } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import './PropertyDetailPage.css';

type Tab = 'overview' | 'floorSetup' | 'rentalRateSetup' | 'units' | 'chargesRateUpdate' | 'documents' | 'photos' | 'history' | 'settings';
const VALID_TABS: Tab[] = ['overview', 'floorSetup', 'rentalRateSetup', 'units', 'chargesRateUpdate', 'documents', 'photos', 'history', 'settings'];

const TAB_LABELS: Partial<Record<Tab, string>> = {
  units: 'P-Units',
  floorSetup: 'Floor Setup',
  rentalRateSetup: 'Rental Rate Setup',
  chargesRateUpdate: 'Charges Rate Update',
};

const STATUS_TRANSITIONS: Record<string, Array<{ value: string; label: string }>> = {
  active:           [{ value: 'under_renovation', label: 'Put Under Renovation' }, { value: 'decommissioned', label: 'Decommission' }],
  under_renovation: [{ value: 'active', label: 'Mark Active' }, { value: 'decommissioned', label: 'Decommission' }],
  decommissioned:   [],
};

export default function PropertyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const dispatch = useAppDispatch();
  const tabParam = searchParams.get('tab') as Tab | null;
  const [activeTab, setActiveTab] = useState<Tab>(() =>
    tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'overview'
  );
  const canViewFloorSetup = usePermission('floor.read');

  useEffect(() => {
    if (tabParam && VALID_TABS.includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [tabParam]);
  const [statusModal, setStatusModal] = useState(false);
  const [newStatus, setNewStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');

  const { data: propertyData, isLoading } = useGetPropertyQuery(id!);
  const property = propertyData?.data;
  const { data: unitStatsData } = useGetUnitStatsQuery(id!, { skip: !id });
  const unitStats = unitStatsData?.data;

  const [updateStatus] = useUpdatePropertyStatusMutation();

  // Keep the sidebar's "Active Property" switcher pointed at whichever property this
  // page is showing — but only when a *different specific* property is already active.
  // If the sidebar is on "All Properties", leave it alone so the user can navigate
  // back to the full property list without it being filtered to just this property.
  const selectedPropertyId = useAppSelector((s) => s.properties.selectedPropertyId);
  useEffect(() => {
    if (id && selectedPropertyId !== null && selectedPropertyId !== ALL_PROPERTIES && selectedPropertyId !== id) {
      dispatch(setSelectedProperty(id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // If the Active Property is switched to a *different specific* property while this page
  // is open, follow it to that property's detail page.
  // When the sidebar is on "All Properties" we simply stay on this detail page — the user
  // may have arrived here by clicking a card from the full list, so we must not bounce them back.
  useEffect(() => {
    if (!id || selectedPropertyId === null || selectedPropertyId === id) return;
    if (selectedPropertyId === ALL_PROPERTIES) return;
    navigate(`/admin/properties/${selectedPropertyId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPropertyId]);

  const handleStatusChange = async () => {
    if (!newStatus) return;
    try {
      await updateStatus({ id: id!, status: newStatus, reason: statusReason || undefined }).unwrap();
      toast.success('Property status updated');
      setStatusModal(false);
      setStatusReason('');
      setNewStatus('');
    } catch { toast.error('Failed to update status'); }
  };

  if (isLoading) return <div className="detail-loading"><div className="loading-pulse" /></div>;
  if (!property) return (
    <div className="page-content ud-page">
      <div className="info-card" style={{ textAlign: 'center', padding: 60 }}>
        <AlertCircle size={48} style={{ opacity: 0.4, marginBottom: 12 }} />
        <h3>Property not found</h3>
        <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/admin/properties')}>
          Close
        </button>
      </div>
    </div>
  );

  const statusBadgeClass =
    property.status === 'active'
      ? 'active'
      : property.status === 'under_renovation'
        ? 'pending'
        : 'inactive';
  const transitions = STATUS_TRANSITIONS[property.status] || [];

  return (
    <div className="page-content ud-page property-detail">
      {/* Top Action Bar — exact same title & Close button X/Y position as Properties List */}
      <div className="page-header ud-top-bar">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Property Detail</h1>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
            {transitions.length > 0 && (
              <PermissionGuard permission="properties.update">
                {transitions.map((t) => {
                  const tone =
                    t.value === 'decommissioned'
                      ? 'pms-act-btn--danger'
                      : t.value === 'under_renovation'
                        ? 'pms-act-btn--warning'
                        : 'pms-act-btn--primary';
                  return (
                    <button
                      key={t.value}
                      type="button"
                      className={`pms-act-btn ${tone}`}
                      onClick={() => { setNewStatus(t.value); setStatusModal(true); }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </PermissionGuard>
            )}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/admin/properties')}
            >
              Close
            </button>
          </div>
        </div>
      </div>

      {/* Standard Framed Hero + Quick Stats Band */}
      <section className="ud-band">
        <div className="ud-hero">
          <div className="property-cover-thumb">
            {property.coverImageUrl
              ? <img src={property.coverImageUrl} alt={property.name} />
              : <Building2 size={26} />}
          </div>
          <div className="ud-info">
            <div className="ud-title-row">
              <h2 className="ud-name" title={property.name}>{property.name}</h2>
              <span className={`status-badge ${statusBadgeClass}`} style={{ textTransform: 'capitalize' }}>
                {property.status.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="ud-meta">
              {property.code && <span className="ud-code">{property.code}</span>}
              <span className="role-chip" style={{ textTransform: 'capitalize' }}>
                {property.propertyType.replace(/_/g, ' ')}
              </span>
              {property.city && (
                <span className="ud-email">
                  <MapPin size={12} /> {[property.city, property.country].filter(Boolean).join(', ')}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Original horizontal quick stats strip */}
        <div className="pd-stats-strip">
          <div className="pd-stat-item"><span className="stat-val">{unitStats?.total ?? property.totalUnits}</span><span className="stat-lbl">Total Units</span></div>
          <div className="pd-stat-item"><span className="stat-val">{unitStats?.occupied ?? 0}</span><span className="stat-lbl">Occupied</span></div>
          <div className="pd-stat-item"><span className="stat-val">{unitStats?.occupancyRate ?? 0}%</span><span className="stat-lbl">Occupancy</span></div>
          <div className="pd-stat-item"><span className="stat-val">{property.currency}</span><span className="stat-lbl">Currency</span></div>
          <div className="pd-stat-item"><span className="stat-val">{property.billingCycle}</span><span className="stat-lbl">Billing Cycle</span></div>
          {property.yearBuilt && <div className="pd-stat-item"><span className="stat-val">{property.yearBuilt}</span><span className="stat-lbl">Year Built</span></div>}
          <div className="pd-stat-item"><span className="stat-val">{property.totalFloors ?? '—'}</span><span className="stat-lbl">Floors</span></div>
        </div>
      </section>

      {/* Standard Framed Body Card (Tabs + Content) */}
      <section className="ud-body">
        <div className="ud-tabs">
          {(['overview', 'floorSetup', 'rentalRateSetup', 'units', 'chargesRateUpdate', 'documents', 'photos', 'history', 'settings'] as Tab[])
            .filter((tab) => tab !== 'floorSetup' || canViewFloorSetup)
            .map((tab) => (
              <button key={tab} type="button" className={activeTab === tab ? 'active' : ''} onClick={() => setActiveTab(tab)}>
                {TAB_LABELS[tab] ?? tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
        </div>

        <div className={`detail-content pd-detail-content${activeTab === 'units' ? ' units-content' : ''}`}>
          {activeTab === 'overview' && <OverviewSection property={property} propertyId={id!} />}
          {activeTab === 'floorSetup' && canViewFloorSetup && <FloorSetupTab propertyId={id!} property={property} />}
          {activeTab === 'rentalRateSetup' && <RentalRateSetupTab propertyId={id!} property={property} />}
          {activeTab === 'units' && <UnitsTab />}
          {activeTab === 'chargesRateUpdate' && <ChargesRateUpdateTab propertyId={id!} property={property} />}
          {activeTab === 'documents' && <DocumentsTab propertyId={id!} />}
          {activeTab === 'photos' && <PhotosTab propertyId={id!} />}
          {activeTab === 'history' && <HistoryTab propertyId={id!} />}
          {activeTab === 'settings' && <SettingsTab property={property} />}
        </div>
      </section>

      {/* Status change modal */}
      {statusModal && (
        <div className="ud-modal-overlay" onClick={() => setStatusModal(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="pd-status-title">
            <div className="ud-modal-head">
              <div>
                <h2 id="pd-status-title">Change Property Status</h2>
                <p>Changing status to <strong style={{ textTransform: 'capitalize' }}>{newStatus.replace(/_/g, ' ')}</strong></p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setStatusModal(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <div className="ud-ov-field">
                <label>Reason (optional)</label>
                <textarea
                  className="ud-ov-input"
                  style={{ height: 'auto', padding: '9px 11px', resize: 'vertical' }}
                  placeholder="Provide a reason for this status change…"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  rows={3}
                  autoFocus
                />
              </div>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setStatusModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={`pms-act-btn ${newStatus === 'decommissioned' ? 'pms-act-btn--danger' : newStatus === 'under_renovation' ? 'pms-act-btn--warning' : 'pms-act-btn--primary'}`}
                onClick={handleStatusChange}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Overview Section (Details + Facilities + Contacts) ──
function OverviewSection({ property, propertyId }: { property: any; propertyId: string }) {
  const [sub, setSub] = useState<'details' | 'facilities' | 'contacts'>('details');
  return (
    <>
      <div className="subtab-row">
        <div className="subtab-toggle">
          <button className={sub === 'details' ? 'active' : ''} onClick={() => setSub('details')}>Details</button>
          <button className={sub === 'facilities' ? 'active' : ''} onClick={() => setSub('facilities')}>Facilities</button>
          <button className={sub === 'contacts' ? 'active' : ''} onClick={() => setSub('contacts')}>Contacts</button>
        </div>
      </div>
      {sub === 'details' && <OverviewTab property={property} />}
      {sub === 'facilities' && <FacilitiesTab propertyId={propertyId} />}
      {sub === 'contacts' && <ContactsTab propertyId={propertyId} />}
    </>
  );
}

// ─── Overview Tab ─────────────────────────────
function OverviewTab({ property }: { property: any }) {
  return (
    <div className="overview-grid">
      {/* Location card */}
      <div className="info-card">
        <h4>Address</h4>
        <div className="info-rows">
          {property.addressLine1 && <div className="info-row"><span className="label">Address Line 1</span><span>{property.addressLine1}</span></div>}
          {property.addressLine2 && <div className="info-row"><span className="label">Address Line 2</span><span>{property.addressLine2}</span></div>}
          {property.city        && <div className="info-row"><span className="label">City</span><span>{property.city}</span></div>}
          {property.state       && <div className="info-row"><span className="label">State / Province</span><span>{property.state}</span></div>}
          {property.postalCode  && <div className="info-row"><span className="label">Postal Code</span><span>{property.postalCode}</span></div>}
          {property.country     && <div className="info-row"><span className="label">Country</span><span>{property.country}</span></div>}
          {property.branch      && <div className="info-row"><span className="label">Branch</span><span>{property.branch.name}</span></div>}
        </div>
        {property.geoLat && property.geoLng && (
          <div className="map-preview">
            <iframe
              title="Property Map"
              src={`https://maps.google.com/maps?q=${property.geoLat},${property.geoLng}&z=15&output=embed`}
              style={{ border: 0, borderRadius: 8, width: '100%', height: 160 }}
              loading="lazy"
            />
          </div>
        )}
      </div>


      {/* Property details */}
      <div className="info-card">
        <h4>Property Details</h4>
        <div className="info-rows">
          {property.legalName      && <div className="info-row"><span className="label">Legal Name</span><span>{property.legalName}</span></div>}
          {property.registrationNo && <div className="info-row"><span className="label">Registration No.</span><span>{property.registrationNo}</span></div>}
          {property.yearBuilt      && <div className="info-row"><span className="label">Year Built</span><span>{property.yearBuilt}</span></div>}
          <div className="info-row"><span className="label">Total Floors</span><span>{property.totalFloors ?? '—'}</span></div>
          {property.totalAreaSqm  && <div className="info-row"><span className="label">Area (sqm)</span><span>{Number(property.totalAreaSqm).toLocaleString()}</span></div>}
          {property.totalAreaSqft && <div className="info-row"><span className="label">Area (sqft)</span><span>{Number(property.totalAreaSqft).toLocaleString()}</span></div>}
        </div>
      </div>

      {/* Manager */}
      {property.manager && (
        <div className="info-card">
          <h4>Property Manager</h4>
          <div className="manager-card">
            <div className="manager-avatar">
              {property.manager.profile
                ? `${property.manager.profile.firstName[0]}${property.manager.profile.lastName[0]}`
                : property.manager.email[0].toUpperCase()}
            </div>
            <div>
              <div className="manager-name">
                {property.manager.profile
                  ? `${property.manager.profile.firstName} ${property.manager.profile.lastName}`
                  : property.manager.email}
              </div>
              <div className="manager-email">{property.manager.email}</div>
            </div>
          </div>
        </div>
      )}

      {/* Billing */}
      <div className="info-card">
        <h4>Billing Settings</h4>
        <div className="info-rows">
          <div className="info-row"><span className="label">Cycle</span><span className="capitalize">{property.billingCycle}</span></div>
          <div className="info-row"><span className="label">Day of Month</span><span>{property.billingDay}</span></div>
          <div className="info-row"><span className="label">Currency</span><span>{property.currency}</span></div>
          <div className="info-row"><span className="label">Timezone</span><span>{property.timezone}</span></div>
        </div>
      </div>
    </div>
  );
}

// ── Facility helpers ─────────────────────────
const FACILITY_ICONS: Record<string, ReactNode> = {
  waves:          <Waves size={18} />,
  dumbbell:       <Dumbbell size={18} />,
  flame:          <Flame size={18} />,
  playground:     <TreePine size={18} />,
  parking:        <Car size={18} />,
  concierge:      <Coffee size={18} />,
  meeting_room:   <Users size={18} />,
  rooftop:        <TreePine size={18} />,
  locker:         <Lock size={18} />,
  ev_charging:    <Zap size={18} />,
  cctv:           <Shield size={18} />,
  access_control: <Lock size={18} />,
  elevator:       <ArrowUp size={18} />,
  laundry:        <ShoppingBag size={18} />,
  mailroom:       <Coffee size={18} />,
  coworking:      <MonitorSmartphone size={18} />,
  restaurant:     <UtensilsCrossed size={18} />,
  retail:         <ShoppingBag size={18} />,
  wifi:           <Wifi size={18} />,
};
const FACILITY_CAT_COLORS: Record<string, string> = {
  recreation:  '#10b981',
  convenience: '#0984e3',
  security:    '#e74c3c',
  utility:     '#00b894',
};

// ─── Facilities Tab ───────────────────────────
function FacilitiesTab({ propertyId }: { propertyId: string }) {
  const confirmDialog = useConfirm();
  const { data } = useGetFacilitiesQuery(propertyId);
  const { data: typesData } = useGetFacilityTypesQuery();
  const [addFacility] = useAddFacilityMutation();
  const [removeFacility] = useRemoveFacilityMutation();
  const [adding, setAdding] = useState(false);
  const [fForm, setFForm] = useState({
    facilityTypeId: '', name: '', floor: '',
    capacity: '', isBookable: false, bookingAdvanceDays: '7',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const facilities = data?.data || [];
  const facilityTypes = typesData?.data || [];
  const assigned = new Set(facilities.map((f) => f.facilityTypeId));

  const resetForm = () => setFForm({ facilityTypeId: '', name: '', floor: '', capacity: '', isBookable: false, bookingAdvanceDays: '7' });

  const handleAdd = async () => {
    if (!fForm.facilityTypeId) { toast.error('Please select a facility type'); return; }
    setIsSubmitting(true);
    try {
      await addFacility({
        propertyId,
        data: {
          facilityTypeId: fForm.facilityTypeId,
          name:           fForm.name.trim() || undefined,
          floor:          fForm.floor.trim() || undefined,
          capacity:       fForm.capacity ? Number(fForm.capacity) : undefined,
          isBookable:     fForm.isBookable,
          bookingAdvanceDays: fForm.isBookable ? Number(fForm.bookingAdvanceDays) : undefined,
        },
      }).unwrap();
      toast.success('Facility added');
      setAdding(false);
      resetForm();
    } catch { toast.error('Failed to add facility'); }
    finally { setIsSubmitting(false); }
  };

  const handleRemove = async (facilityId: string) => {
    if (!(await confirmDialog('Remove this facility?', { danger: true, confirmText: 'Remove' }))) return;
    try { await removeFacility({ propertyId, facilityId }).unwrap(); toast.success('Removed'); }
    catch { toast.error('Failed to remove'); }
  };

  return (
    <div className="tab-section">
      <div className="ud-card-head" style={{ marginBottom: 14 }}>
        <div className="ud-card-head-left">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Facilities &amp; Amenities</h3>
          <span className="ud-count-pill">{facilities.length}</span>
        </div>
        <PermissionGuard permission="properties.update">
          <button
            type="button"
            className={`pms-act-btn ${adding ? 'pms-act-btn--outline' : 'pms-act-btn--primary'}`}
            onClick={() => { setAdding(!adding); if (adding) resetForm(); }}
          >
            {adding ? 'Cancel' : 'New'}
          </button>
        </PermissionGuard>
      </div>

      {adding && (
        <div className="rich-facility-form">
          <div className="rff-row">
            <div className="rff-field rff-grow">
              <label>Facility Type *</label>
              <select value={fForm.facilityTypeId} onChange={e => setFForm(f => ({ ...f, facilityTypeId: e.target.value }))}>
                <option value="">Select type…</option>
                {facilityTypes.filter(t => !assigned.has(t.id)).map(t => (
                  <option key={t.id} value={t.id}>{t.name} ({t.category})</option>
                ))}
              </select>
            </div>
            <div className="rff-field rff-grow">
              <label>Display Name <span className="rff-opt">(optional override)</span></label>
              <input
                placeholder={facilityTypes.find(t => t.id === fForm.facilityTypeId)?.name || 'e.g. Rooftop Pool'}
                value={fForm.name}
                onChange={e => setFForm(f => ({ ...f, name: e.target.value }))}
              />
            </div>
          </div>
          <div className="rff-row">
            <div className="rff-field">
              <label>Floor / Location</label>
              <input placeholder="e.g. B1 or 30F" value={fForm.floor} onChange={e => setFForm(f => ({ ...f, floor: e.target.value }))} />
            </div>
            <div className="rff-field">
              <label>Capacity <span className="rff-opt">(persons)</span></label>
              <input type="number" min={0} placeholder="e.g. 50" value={fForm.capacity} onChange={e => setFForm(f => ({ ...f, capacity: e.target.value }))} />
            </div>
          </div>
          <div className="rff-row rff-check-row">
            <label className="rff-checkbox-label">
              <input
                type="checkbox"
                checked={fForm.isBookable}
                onChange={e => setFForm(f => ({ ...f, isBookable: e.target.checked }))}
              />
              <CheckCircle size={14} /> Bookable by tenants
            </label>
            {fForm.isBookable && (
              <div className="rff-field">
                <label>Advance booking (days)</label>
                <input type="number" min={1} max={90} value={fForm.bookingAdvanceDays}
                  onChange={e => setFForm(f => ({ ...f, bookingAdvanceDays: e.target.value }))} style={{ width: 80 }} />
              </div>
            )}
          </div>
          <div className="form-actions pms-action-bar" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => { setAdding(false); resetForm(); }}>Cancel</button>
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleAdd} disabled={isSubmitting}>{isSubmitting ? 'Adding…' : 'Add Facility'}</button>
          </div>
        </div>
      )}

      {facilities.length === 0 ? (
        <div className="empty-section">No facilities configured yet</div>
      ) : (
        <div className="facilities-grid">
          {facilities.map((f) => {
            const iconKey = f.facilityType?.icon || '';
            const catColor = FACILITY_CAT_COLORS[f.facilityType?.category || ''] || '#10b981';
            return (
              <div key={f.id} className="facility-card">
                <div className="facility-icon" style={{ background: `${catColor}18`, color: catColor }}>
                  {FACILITY_ICONS[iconKey] || <Wrench size={18} />}
                </div>
                <div className="facility-info">
                  <span className="facility-name">{f.name || f.facilityType?.name}</span>
                  <span className="facility-category">{f.facilityType?.category}</span>
                  <div className="facility-meta">
                    {f.floor    && <span className="facility-floor"><MapPin size={10} /> {f.floor}</span>}
                    {f.capacity && <span className="facility-capacity"><Users size={10} /> {f.capacity} cap.</span>}
                  </div>
                  {f.isBookable && (
                    <span className="facility-bookable">
                      <CheckCircle size={11} /> Bookable · {f.bookingAdvanceDays ?? 7}d advance
                    </span>
                  )}
                </div>
                <PermissionGuard permission="properties.update">
                  <button className="remove-btn" onClick={() => handleRemove(f.id)}><Trash2 size={14} /></button>
                </PermissionGuard>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Contact helpers ──────────────────────────
const CONTACT_ROLES = [
  { value: 'building_manager', label: 'Building Manager' },
  { value: 'security',         label: 'Security' },
  { value: 'maintenance',      label: 'Maintenance' },
  { value: 'emergency',        label: 'Emergency' },
  { value: 'leasing',          label: 'Leasing Agent' },
  { value: 'other',            label: 'Other' },
];
const CHANNEL_ICONS: Record<ContactChannelType, LucideIcon> = {
  phone: Phone, mobile: Smartphone, email: Mail, viber: MessageCircle, whatsapp: MessageCircle,
  telegram: Send, sms: MessageSquare, website: Globe, other: MoreHorizontal,
};
/** Channel types in the order they are suggested when a new row is added. */
const CHANNEL_SUGGESTION_ORDER: ContactChannelType[] = ['mobile', 'email', 'viber', 'telegram', 'whatsapp', 'phone', 'sms', 'website', 'other'];

const CHANNEL_COLORS: Record<ContactChannelType, string> = {
  phone: '#10b981', mobile: '#10b981', email: '#f59e0b', viber: '#7360f2', whatsapp: '#25d366',
  telegram: '#229ed9', sms: '#14b8a6', website: '#3b82f6', other: '#94a3b8',
};
const ROLE_ICONS: Record<string, LucideIcon> = {
  building_manager: Building2, security: Shield, maintenance: Wrench, emergency: AlertCircle, leasing: Briefcase, other: Users,
};

interface IconSelectOption { value: string; label: string; icon: LucideIcon; color?: string }

/** Dropdown whose options carry an icon (a native <select> cannot render icons inside its list). */
function IconSelect({ value, options, onChange, ariaLabel, invalid }: {
  value: string;
  options: IconSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const selected = options[index];
  const SelectedIcon = selected.icon;

  const onButtonKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? Math.min(options.length - 1, index + 1) : Math.max(0, index - 1);
    onChange(options[next].value);
  };

  return (
    <div className={`cf-dd${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="cf-dd-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onButtonKeyDown}
      >
        <span className="cf-dd-icon" style={{ color: selected.color }}><SelectedIcon size={15} /></span>
        <span className="cf-dd-label">{selected.label}</span>
        <ChevronDown size={14} className="cf-dd-chev" />
      </button>
      {open && (
        <ul className="cf-dd-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((o) => {
            const OptionIcon = o.icon;
            const isSelected = o.value === value;
            return (
              <li
                key={o.value}
                role="option"
                aria-selected={isSelected}
                className={`cf-dd-option${isSelected ? ' is-selected' : ''}`}
                onClick={() => { onChange(o.value); setOpen(false); }}
              >
                <span className="cf-dd-icon" style={{ color: o.color }}><OptionIcon size={15} /></span>
                <span className="cf-dd-label">{o.label}</span>
                {isSelected && <Check size={13} className="cf-dd-check" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const ROLE_OPTIONS: IconSelectOption[] = CONTACT_ROLES.map((r) => ({ value: r.value, label: r.label, icon: ROLE_ICONS[r.value] ?? Users }));
const CHANNEL_SELECT_OPTIONS: IconSelectOption[] = CONTACT_CHANNEL_OPTIONS.map((o) => ({
  value: o.value, label: o.label, icon: CHANNEL_ICONS[o.value], color: CHANNEL_COLORS[o.value],
}));

interface ChannelRow { key: number; type: ContactChannelType; value: string; touched?: boolean }
let channelRowKey = 0;
const newChannelRow = (type: ContactChannelType = 'mobile', value = ''): ChannelRow => ({ key: ++channelRowKey, type, value });
const BLANK_CONTACT = { role: 'building_manager', name: '', isPrimary: false };

// ─── Contacts Tab ─────────────────────────────
function ContactsTab({ propertyId }: { propertyId: string }) {
  const confirmDialog = useConfirm();
  const { data } = useGetContactsQuery(propertyId);
  const [addContact] = useAddContactMutation();
  const [updateContact] = useUpdateContactMutation();
  const [removeContact] = useRemoveContactMutation();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...BLANK_CONTACT });
  const [channelRows, setChannelRows] = useState<ChannelRow[]>(() => [newChannelRow()]);
  const [showErrors, setShowErrors] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [isRemoving, setIsRemoving] = useState<string | null>(null);

  const contacts = data?.data || [];
  // Same rule the public page uses to pick its leasing contact (security / maintenance / emergency are never shown).
  const hasPublicContact = contacts.some(
    (c) => !['security', 'maintenance', 'emergency'].includes(c.role) && contactChannelsOf(c).some((ch) => ch.type !== 'other'),
  );

  const resetValidation = () => { setShowErrors(false); setNameTouched(false); };
  const nameError = (showErrors || nameTouched) && !form.name.trim() ? 'Full name is required' : null;
  const rowError = (row: ChannelRow) => (showErrors || row.touched ? validateChannelEntry(row) : null);

  const openNewForm = () => {
    resetValidation();
    setEditingId(null);
    setForm({ ...BLANK_CONTACT });
    setChannelRows([newChannelRow()]);
    setShowForm(true);
  };
  const addChannelRow = () => {
    setChannelRows((rows) => {
      const used = new Set(rows.map((r) => r.type));
      return [...rows, newChannelRow(CHANNEL_SUGGESTION_ORDER.find((tp) => !used.has(tp)) ?? 'other')];
    });
  };
  const updateChannelRow = (key: number, patch: Partial<ChannelRow>) =>
    setChannelRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeChannelRow = (key: number) => setChannelRows((rows) => rows.filter((r) => r.key !== key));

  const handleSave = async () => {
    setShowErrors(true);
    const filled = channelRows.map((r) => ({ type: r.type, value: r.value.trim() })).filter((r) => r.value);
    if (!form.name.trim() || filled.some((ch) => validateChannelEntry(ch))) {
      toast.error('Please fix the highlighted fields');
      return;
    }
    // A property has one primary contact: warn before taking the flag away from someone else.
    const currentPrimary = form.isPrimary ? contacts.find((c) => c.isPrimary && c.id !== editingId) : undefined;
    if (currentPrimary) {
      const ok = await confirmDialog(
        `${currentPrimary.name} is already the primary contact. Make ${form.name.trim()} the primary contact instead?`,
        { confirmText: 'Make primary' },
      );
      if (!ok) return;
    }
    const payload = { role: form.role, name: form.name.trim(), isPrimary: form.isPrimary, channels: filled };
    setIsAdding(true);
    try {
      if (editingId) {
        await updateContact({ propertyId, contactId: editingId, data: payload }).unwrap();
        toast.success('Contact updated');
      } else {
        await addContact({ propertyId, data: payload }).unwrap();
        toast.success('Contact added');
      }
      setShowForm(false);
      setEditingId(null);
      setForm({ ...BLANK_CONTACT });
      setChannelRows([newChannelRow()]);
      resetValidation();
    } catch (e) {
      const err = e as { data?: { errors?: { message?: string }[]; message?: string } };
      toast.error(err?.data?.errors?.[0]?.message || err?.data?.message || 'Failed to save contact');
    }
    finally { setIsAdding(false); }
  };

  const handleEdit = (c: typeof contacts[0]) => {
    resetValidation();
    setEditingId(c.id);
    setForm({ role: c.role, name: c.name, isPrimary: c.isPrimary });
    const rows = contactChannelsOf(c).map((ch) => newChannelRow(ch.type, ch.value));
    setChannelRows(rows.length > 0 ? rows : [newChannelRow()]);
    setShowForm(true);
  };

  const handleRemove = async (contactId: string) => {
    if (!(await confirmDialog('Remove this contact?', { danger: true, confirmText: 'Remove' }))) return;
    setIsRemoving(contactId);
    try { await removeContact({ propertyId, contactId }).unwrap(); toast.success('Removed'); }
    catch { toast.error('Failed'); }
    finally { setIsRemoving(null); }
  };

  return (
    <div className="tab-section kc-section">
      <div className="ud-card-head kc-head">
        <div className="ud-card-head-left">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Key Contacts</h3>
          <span className="ud-count-pill">{contacts.length}</span>
        </div>
        <PermissionGuard permission="properties.update">
          <button
            type="button"
            className={`pms-act-btn ${showForm ? 'pms-act-btn--outline' : 'pms-act-btn--primary'}`}
            onClick={() => { if (showForm) { setShowForm(false); setEditingId(null); resetValidation(); } else openNewForm(); }}
          >
            {showForm ? 'Cancel' : 'New'}
          </button>
        </PermissionGuard>
      </div>

      {data && !hasPublicContact && (
        <div className="contact-public-notice" role="note">
          <AlertCircle size={15} />
          <span>
            No public leasing contact yet. The public page falls back to the company phone / email (if set) and every
            enquiry is saved as a lead. Add a contact with a phone or email (e.g. Leasing Agent or Building Manager) to
            show it instead.
          </span>
        </div>
      )}

      {showForm && (
        <div className="contact-form cf kc-form-card">
          <div className="cf-header">
            <div className="cf-title">{editingId ? 'Edit Contact' : 'New Contact'}</div>
          </div>

          <div className="cf-section">
            <div className="cf-grid">
              <div className="cf-field">
                <span>Role</span>
                <IconSelect
                  ariaLabel="Role"
                  value={form.role}
                  options={ROLE_OPTIONS}
                  onChange={(role) => setForm({ ...form, role })}
                />
              </div>
              <div className="cf-field">
                <span>Full name <b>*</b></span>
                <input
                  className={nameError ? 'is-invalid' : ''}
                  placeholder="e.g. U Aung Kyaw"
                  value={form.name}
                  aria-invalid={Boolean(nameError)}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  onBlur={() => setNameTouched(true)}
                />
                {nameError && <div className="cf-error">{nameError}</div>}
              </div>
            </div>
          </div>

          <div className="cf-section">
            <div className="cf-channels">
              {channelRows.length === 0
                ? <div className="cf-channels-empty">No channel yet. Add a phone, email or messaging app.</div>
                : (
                  <div className="cf-channels-head" aria-hidden="true">
                    <span>Type</span>
                    <span>Number / username / address</span>
                    <span />
                  </div>
                )}
              {channelRows.map((row) => {
                const opt = channelOption(row.type);
                const error = rowError(row);
                return (
                  <div className="cf-channel-item" key={row.key}>
                    <div className="cf-channel">
                      <IconSelect
                        ariaLabel="Channel type"
                        value={row.type}
                        options={CHANNEL_SELECT_OPTIONS}
                        onChange={(type) => updateChannelRow(row.key, { type: type as ContactChannelType })}
                      />
                      <input
                        className={`cf-channel-value${error ? ' is-invalid' : ''}`}
                        type={opt.input}
                        aria-label={`${opt.label} value`}
                        aria-invalid={Boolean(error)}
                        placeholder={opt.placeholder}
                        value={row.value}
                        onChange={e => updateChannelRow(row.key, { value: e.target.value })}
                        onBlur={() => updateChannelRow(row.key, { touched: true })}
                      />
                      <button type="button" className="cf-channel-remove" title="Remove channel" onClick={() => removeChannelRow(row.key)}>
                        <X size={14} />
                      </button>
                    </div>
                    {error && <div className="cf-error cf-channel-error">{error}</div>}
                  </div>
                );
              })}
            </div>
            <button type="button" className="cf-add-channel" onClick={addChannelRow}>
              <Plus size={13} /> Add channel
            </button>
            <div className="cf-hint">
              Viber, WhatsApp, Telegram and email channels become one-tap buttons on the public leasing page.
            </div>
          </div>

          <label className="cf-primary">
            <input type="checkbox" checked={form.isPrimary} onChange={e => setForm({ ...form, isPrimary: e.target.checked })} />
            <Star size={13} />
            <span>Mark as primary contact</span>
          </label>

          <div className="form-actions cf-actions pms-action-bar" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => { setShowForm(false); setEditingId(null); resetValidation(); }}>Cancel</button>
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSave} disabled={isAdding}>
              {isAdding ? 'Saving…' : editingId ? 'Save' : 'Create'}
            </button>
          </div>
        </div>
      )}

      {contacts.length === 0
        ? <div className="empty-section">No contacts added yet</div>
        : <div className="kc-grid">
            {contacts.map((c) => {
              const roleLabel = CONTACT_ROLES.find(r => r.value === c.role)?.label || c.role.replace(/_/g, ' ');
              const channels = contactChannelsOf(c);
              return (
                <div key={c.id} className={`contact-card kc-card${c.isPrimary ? ' is-primary' : ''}`}>
                  <div className="kc-card-top">
                    <div className={`kc-avatar${c.isPrimary ? ' is-primary' : ''}`}>
                      {c.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="kc-identity">
                      <div className="kc-name-row">
                        <span className="kc-name" title={c.name}>{c.name}</span>
                        {c.isPrimary && (
                          <span className="kc-primary-pill">
                            <Star size={10} /> Primary
                          </span>
                        )}
                      </div>
                      <span className="kc-role-chip">{roleLabel}</span>
                    </div>
                    <PermissionGuard permission="properties.update">
                      <div className="kc-actions">
                        <button type="button" className="kc-act-btn" title="Edit" onClick={() => handleEdit(c)}>
                          <Edit3 size={13} />
                        </button>
                        <button type="button" className="kc-act-btn is-danger" title="Remove" disabled={isRemoving === c.id} onClick={() => handleRemove(c.id)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </PermissionGuard>
                  </div>

                  {channels.length > 0 && (
                    <div className="kc-channels">
                      {channels.map((ch, i) => {
                        const Icon = CHANNEL_ICONS[ch.type];
                        return (
                          <span key={`${ch.type}-${i}`} className={`kc-chan is-${ch.type}`} title={channelOption(ch.type).label}>
                            <Icon size={12} />
                            <span className="kc-chan-val">{ch.value}</span>
                            {!['phone', 'email'].includes(ch.type) && (
                              <span className="kc-chan-tag">{channelOption(ch.type).label}</span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
      }
    </div>
  );
}

// ─── Photos Tab ───────────────────────────────
function PhotosTab({ propertyId }: { propertyId: string }) {
  const confirmDialog = useConfirm();
  const { data } = useGetPhotosQuery(propertyId);
  const [uploadPhotos] = useUploadPhotosMutation();
  const [setCover] = useSetCoverPhotoMutation();
  const [deletePhoto] = useDeletePhotoMutation();
  const [reorderPhotos] = useReorderPhotosMutation();
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);

  const photos = [...(data?.data || [])].sort((a, b) => {
    if (a.isCover !== b.isCover) return a.isCover ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    const formData = new FormData();
    Array.from(files).forEach((f) => formData.append('photos', f));
    try {
      await uploadPhotos({ propertyId, formData }).unwrap();
      toast.success(`${files.length} photo(s) uploaded`);
    } catch { toast.error('Upload failed'); }
    e.target.value = '';
  };

  // ── DnD handlers ──
  const handleDragStart = useCallback((idx: number) => {
    setDragIdx(idx);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, idx: number) => {
    e.preventDefault();
    setDragOverIdx(idx);
  }, []);

  const handleDrop = useCallback(async (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    // Reorder locally then send to API
    const reordered = [...photos];
    const [moved] = reordered.splice(dragIdx, 1);
    reordered.splice(targetIdx, 0, moved);
    const newOrder = reordered.map((p) => p.id);
    setDragIdx(null);
    setDragOverIdx(null);
    try {
      await reorderPhotos({ propertyId, order: newOrder }).unwrap();
      toast.success('Photo order saved');
    } catch { toast.error('Failed to reorder'); }
  }, [dragIdx, photos, propertyId, reorderPhotos]);

  const handleDragEnd = useCallback(() => {
    setDragIdx(null);
    setDragOverIdx(null);
  }, []);

  // ── Lightbox keyboard navigation ──
  useEffect(() => {
    if (lightboxIdx === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      else if (e.key === 'ArrowRight' && lightboxIdx < photos.length - 1) setLightboxIdx(lightboxIdx + 1);
      else if (e.key === 'ArrowLeft' && lightboxIdx > 0) setLightboxIdx(lightboxIdx - 1);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [lightboxIdx, photos.length]);

  // Focus lightbox on open for keyboard events
  useEffect(() => {
    if (lightboxIdx !== null) lightboxRef.current?.focus();
  }, [lightboxIdx]);

  return (
    <div className="tab-section">
      <div className="ud-card-head" style={{ marginBottom: 14 }}>
        <div className="ud-card-head-left">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Photo Gallery</h3>
          <span className="ud-count-pill">{photos.length}</span>
        </div>
        <div className="section-header-actions pms-action-bar">
          {photos.length > 1 && <span className="drag-hint"><GripVertical size={12} /> Drag to reorder</span>}
          <PermissionGuard permission="properties.update">
            <label className="pms-act-btn pms-act-btn--primary upload-label" style={{ cursor: 'pointer' }}>
              Upload Photos
              <input type="file" multiple accept="image/*" hidden onChange={handleUpload} />
            </label>
          </PermissionGuard>
        </div>
      </div>

      {photos.length === 0
        ? <div className="empty-section"><Camera size={32} /><p>No photos uploaded yet</p></div>
        : <div className="photos-grid">
            {photos.map((photo, idx) => (
              <div
                key={photo.id}
                className={`photo-card${photo.isCover ? ' is-cover' : ''}${dragIdx === idx ? ' dragging' : ''}${dragOverIdx === idx ? ' drag-over' : ''}`}
                draggable
                onDragStart={() => handleDragStart(idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDrop={() => handleDrop(idx)}
                onDragEnd={handleDragEnd}
              >
                <div className="photo-drag-handle"><GripVertical size={14} /></div>
                <img src={photo.url} alt="" loading="lazy" onClick={() => setLightboxIdx(idx)} />
                <div className="photo-sort-badge">#{idx + 1}</div>
                {photo.isCover && <div className="cover-badge"><Star size={12} /> Cover</div>}
                <PermissionGuard permission="properties.update">
                  <div className="photo-actions">
                    {!photo.isCover && (
                      <button title="Set as cover" onClick={async () => {
                        try { await setCover({ propertyId, photoId: photo.id }).unwrap(); toast.success('Cover updated'); }
                        catch { toast.error('Failed'); }
                      }}><Star size={14} /></button>
                    )}
                    <button className="danger" title="Delete" onClick={async () => {
                      if (!(await confirmDialog('Delete this photo?', { danger: true, confirmText: 'Delete' }))) return;
                      try { await deletePhoto({ propertyId, photoId: photo.id }).unwrap(); toast.success('Deleted'); }
                      catch { toast.error('Failed'); }
                    }}><Trash2 size={14} /></button>
                  </div>
                </PermissionGuard>
              </div>
            ))}
          </div>
      }

      {/* Enhanced Lightbox with prev/next */}
      {lightboxIdx !== null && photos[lightboxIdx] && (
        <div className="lightbox" ref={lightboxRef} tabIndex={-1} onClick={() => setLightboxIdx(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            {lightboxIdx > 0 && (
              <button className="lightbox-nav lightbox-prev" onClick={() => setLightboxIdx(lightboxIdx - 1)}>
                <ChevronLeft size={28} />
              </button>
            )}
            <img src={photos[lightboxIdx].url} alt="Full size" />
            {lightboxIdx < photos.length - 1 && (
              <button className="lightbox-nav lightbox-next" onClick={() => setLightboxIdx(lightboxIdx + 1)}>
                <ChevronRight size={28} />
              </button>
            )}
            <div className="lightbox-counter">
              {lightboxIdx + 1} / {photos.length}
            </div>
          </div>
          <button className="lightbox-close" onClick={() => setLightboxIdx(null)}><X size={24} /></button>
        </div>
      )}
    </div>
  );
}

// ─── History Tab ──────────────────────────────
function HistoryTab({ propertyId }: { propertyId: string }) {
  const { data } = useGetStatusHistoryQuery(propertyId);
  const history = data?.data || [];

  const statusTone = (status?: string | null) => {
    if (status === 'active') return 'active';
    if (status === 'under_renovation') return 'pending';
    if (status === 'decommissioned') return 'danger';
    return 'inactive';
  };

  return (
    <div className="tab-section">
      <div className="ud-card-head" style={{ marginBottom: 16 }}>
        <div className="ud-card-head-left">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Status History</h3>
          <span className="ud-count-pill">{history.length}</span>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="empty-section">No status changes recorded yet</div>
      ) : (
        <div className="pd-hist-list">
          {history.map((h) => {
            const toTone = statusTone(h.toStatus);
            const author = h.changedByUser
              ? h.changedByUser.profile
                ? `${h.changedByUser.profile.firstName} ${h.changedByUser.profile.lastName}`.trim()
                : h.changedByUser.email
              : null;
            return (
              <div key={h.id} className="pd-hist-item">
                <span className={`pd-hist-dot is-${toTone}`} aria-hidden="true" />
                <div className="pd-hist-card">
                  <div className="pd-hist-top">
                    <div className="pd-hist-change">
                      {h.fromStatus ? (
                        <span className={`status-badge ${statusTone(h.fromStatus)}`} style={{ textTransform: 'capitalize' }}>
                          {h.fromStatus.replace(/_/g, ' ')}
                        </span>
                      ) : (
                        <span className="status-badge inactive">Initial</span>
                      )}
                      <ChevronRight size={14} className="pd-hist-arrow" />
                      <span className={`status-badge ${toTone}`} style={{ textTransform: 'capitalize' }}>
                        {h.toStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <span className="pd-hist-time">{new Date(h.changedAt).toLocaleString()}</span>
                  </div>
                  {h.reason && <p className="pd-hist-reason">{h.reason}</p>}
                  {author && <div className="pd-hist-author">Changed by <strong>{author}</strong></div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Settings Tab ─────────────────────────────
const BILLING_CYCLES = [
  { value: 'monthly',       label: 'Monthly' },
  { value: 'quarterly',     label: 'Quarterly' },
  { value: 'semi_annual',   label: 'Semi-Annual' },
  { value: 'tri_quarterly', label: 'Tri-Quarterly' },
  { value: 'annual',        label: 'Annual' },
];
const TIMEZONES  = ['UTC','America/New_York','America/Chicago','America/Los_Angeles','Europe/London','Europe/Paris','Asia/Singapore','Asia/Tokyo','Asia/Bangkok','Asia/Yangon','Asia/Dubai','Australia/Sydney'];

const PENALTY_MODES = [
  { value: 'formula', label: 'Formula — Min(Max Months, Remaining × %)' },
  { value: 'fixed',   label: 'Fixed Amount' },
  { value: 'percent', label: 'Percentage of Monthly Rent' },
] as const;

type PenaltyMode = typeof PENALTY_MODES[number]['value'];

function SettingsTab({ property }: { property: any }) {
  const [updateProperty, { isLoading }] = useUpdatePropertyMutation();
  const { isV6Active } = useV6IntegrationStatus(property.id);
  const rawPolicy = property.settings?.earlyTerminationPolicy || {};

  const [form, setForm] = useState({
    billingCycle:               property.billingCycle || 'monthly',
    billingDay:                 String(property.billingDay || 1),
    currency:                   property.currency || 'USD',
    timezone:                   property.timezone || 'UTC',
    useAccountAndJournalEntry:  isV6Active ? false : property.settings?.useAccountAndJournalEntry === true,
    penaltyEnabled:             rawPolicy.enabled === undefined ? true : Boolean(rawPolicy.enabled),
    penaltyMode:                (['formula', 'fixed', 'percent'].includes(rawPolicy.mode) ? rawPolicy.mode : 'formula') as PenaltyMode,
    penaltyMaxMonths:           String(rawPolicy.maxMonths ?? 3),
    penaltyRemainingPct:        String(rawPolicy.remainingPercent ?? 50),
    penaltyFixedAmount:         String(rawPolicy.fixedAmount ?? 0),
  });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const p = property.settings?.earlyTerminationPolicy || {};
    setForm({
      billingCycle:               property.billingCycle || 'monthly',
      billingDay:                 String(property.billingDay || 1),
      currency:                   property.currency || 'USD',
      timezone:                   property.timezone || 'UTC',
      useAccountAndJournalEntry:  isV6Active ? false : property.settings?.useAccountAndJournalEntry === true,
      penaltyEnabled:             p.enabled === undefined ? true : Boolean(p.enabled),
      penaltyMode:                (['formula', 'fixed', 'percent'].includes(p.mode) ? p.mode : 'formula') as PenaltyMode,
      penaltyMaxMonths:           String(p.maxMonths ?? 3),
      penaltyRemainingPct:        String(p.remainingPercent ?? 50),
      penaltyFixedAmount:         String(p.fixedAmount ?? 0),
    });
  }, [property.id, property.billingCycle, property.billingDay, property.currency, property.timezone, property.settings, isV6Active]);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm(f => ({ ...f, [k]: v }));
    setSaved(false);
  };

  const handleSave = async () => {
    const day = Number(form.billingDay);
    if (isNaN(day) || day < 1 || day > 28) {
      toast.error('Billing day must be between 1 and 28');
      return;
    }
    const maxMonths = Number(form.penaltyMaxMonths);
    const remainingPercent = Number(form.penaltyRemainingPct);
    const fixedAmount = Number(form.penaltyFixedAmount);
    if (!Number.isFinite(maxMonths) || maxMonths < 0) {
      toast.error('Max months of rent must be 0 or greater');
      return;
    }
    if (!Number.isFinite(remainingPercent) || remainingPercent < 0 || remainingPercent > 1000) {
      toast.error('Percentage must be between 0 and 1000');
      return;
    }
    if (!Number.isFinite(fixedAmount) || fixedAmount < 0) {
      toast.error('Fixed penalty amount must be 0 or greater');
      return;
    }

    try {
      await updateProperty({
        id: property.id,
        data: {
          billingCycle: form.billingCycle,
          billingDay:   day,
          currency:     form.currency,
          timezone:     form.timezone,
          settings: {
            ...(property.settings || {}),
            useAccountAndJournalEntry: isV6Active ? false : form.useAccountAndJournalEntry,
            earlyTerminationPolicy: {
              enabled:          form.penaltyEnabled,
              mode:             form.penaltyMode,
              maxMonths,
              remainingPercent,
              fixedAmount,
            },
          },
        },
      }).unwrap();
      toast.success('Settings saved');
      setSaved(true);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to save settings');
    }
  };

  return (
    <div className="tab-section pd-set-page">
      <div className="ud-card-head">
        <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Property Settings</h3>
        <PermissionGuard permission="properties.update">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={handleSave}
            disabled={isLoading}
          >
            {isLoading ? 'Saving…' : saved ? 'Saved' : 'Save'}
          </button>
        </PermissionGuard>
      </div>

      <div className="pd-set-grid">
        {/* Billing & Accounting */}
        <div className="ud-card pd-set-card">
          <h4>Billing &amp; Accounting</h4>

          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Billing Cycle</label>
              <select
                className="ud-ov-input"
                value={form.billingCycle}
                onChange={e => set('billingCycle', e.target.value)}
              >
                {BILLING_CYCLES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>

            <div className="ud-ov-field">
              <label>Billing Day (1–28)</label>
              <input
                type="number"
                className="ud-ov-input"
                min={1} max={28}
                value={form.billingDay}
                onChange={e => set('billingDay', e.target.value)}
              />
            </div>

            <div className="ud-ov-field">
              <label>Timezone</label>
              <select
                className="ud-ov-input"
                value={form.timezone}
                onChange={e => set('timezone', e.target.value)}
              >
                {TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
              </select>
            </div>

            <div className="ud-ov-field">
              <label>Currency</label>
              <select
                className="ud-ov-input"
                value={form.currency}
                disabled
                title="Currency cannot be changed after property creation"
              >
                {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          {!isV6Active && (
            <div className="pd-set-toggle-box">
              <div className="pd-set-toggle-info">
                <div className="pd-set-toggle-title">Use Account &amp; Journal Entry</div>
                <div className="pd-set-hint">Auto-generate journal entries for invoices, receipts, and payments.</div>
              </div>
              <button
                type="button"
                className={`toggle-switch ${form.useAccountAndJournalEntry ? 'on' : ''}`}
                onClick={() => set('useAccountAndJournalEntry', !form.useAccountAndJournalEntry)}
                aria-pressed={form.useAccountAndJournalEntry}
              >
                <span className="toggle-knob" />
              </button>
            </div>
          )}
        </div>

        {/* Early Termination Policy */}
        <div className="ud-card pd-set-card">
          <h4>Early Termination Policy</h4>

          <div className="pd-set-toggle-box pd-set-toggle-box--top">
            <div className="pd-set-toggle-info">
              <div className="pd-set-toggle-title">Early Termination Penalty</div>
              <div className="pd-set-hint">Apply a penalty when a lease ends before its expiry date.</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${form.penaltyEnabled ? 'on' : ''}`}
              onClick={() => set('penaltyEnabled', !form.penaltyEnabled)}
              aria-pressed={form.penaltyEnabled}
            >
              <span className="toggle-knob" />
            </button>
          </div>

          {form.penaltyEnabled && (
            <>
              <div className="ud-ov-field">
                <label>Calculation Mode</label>
                <select
                  className="ud-ov-input"
                  value={form.penaltyMode}
                  onChange={e => set('penaltyMode', e.target.value as PenaltyMode)}
                >
                  {PENALTY_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>

              {form.penaltyMode === 'formula' && (
                <div className="ud-edit-grid">
                  <div className="ud-ov-field">
                    <label>Max Months of Rent</label>
                    <input
                      type="number"
                      className="ud-ov-input"
                      min={0}
                      step="0.5"
                      value={form.penaltyMaxMonths}
                      onChange={e => set('penaltyMaxMonths', e.target.value)}
                    />
                  </div>
                  <div className="ud-ov-field">
                    <label>Remaining-Month (%)</label>
                    <input
                      type="number"
                      className="ud-ov-input"
                      min={0}
                      max={1000}
                      step="1"
                      value={form.penaltyRemainingPct}
                      onChange={e => set('penaltyRemainingPct', e.target.value)}
                    />
                  </div>
                </div>
              )}

              {form.penaltyMode === 'percent' && (
                <div className="ud-ov-field">
                  <label>Rent Percentage (%)</label>
                  <input
                    type="number"
                    className="ud-ov-input"
                    min={0}
                    max={1000}
                    step="1"
                    value={form.penaltyRemainingPct}
                    onChange={e => set('penaltyRemainingPct', e.target.value)}
                  />
                </div>
              )}

              {form.penaltyMode === 'fixed' && (
                <div className="ud-ov-field">
                  <label>Fixed Penalty Amount ({form.currency})</label>
                  <input
                    type="number"
                    className="ud-ov-input"
                    min={0}
                    step="0.01"
                    value={form.penaltyFixedAmount}
                    onChange={e => set('penaltyFixedAmount', e.target.value)}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════
// DOCUMENTS TAB
// ═══════════════════════════════════════════════════
function DocumentsTab({ propertyId }: { propertyId: string }) {
  const { data, isLoading } = useGetDocumentsQuery({ entityType: 'property', entityId: propertyId, limit: '50' });
  const documents = data?.data || [];

  const CATEGORY_ICONS: Record<string, React.ReactNode> = {
    contract: <Briefcase size={14} />, legal: <Shield size={14} />,
    financial: <DollarSign size={14} />, compliance: <CheckCircle size={14} />,
    photo: <Camera size={14} />, other: <FileText size={14} />,
  };

  const STATUS_COLORS: Record<string, string> = {
    active: '#27ae60', expired: '#e74c3c', archived: '#95a5a6', pending_review: '#f39c12',
  };

  return (
    <div className="tab-section">
      <div className="section-header">
        <h3>Documents</h3>
        <Link to="/admin/documents" className="pms-act-btn pms-act-btn--primary" style={{ textDecoration: 'none' }}>
          Manage Documents
        </Link>
      </div>

      {isLoading ? (
        <TableSkeleton columns={4} rows={4} />
      ) : documents.length === 0 ? (
        <div className="empty-section"><FileText size={32} /><p>No documents linked to this property</p></div>
      ) : (
        <div className="documents-grid">
          {documents.map(doc => (
            <Link key={doc.id} to={`/admin/documents`} className="document-card" style={{ textDecoration: 'none' }}>
              <div className="doc-icon">
                {CATEGORY_ICONS[doc.category || 'other'] || <FileText size={14} />}
              </div>
              <div className="doc-info">
                <span className="doc-name">{doc.name}</span>
                <span className="doc-meta">
                  {doc.extension?.toUpperCase()} · {doc.fileSizeFormatted} · v{doc.currentVersion}
                </span>
              </div>
              <div className="doc-status">
                <span className="status-dot" style={{ background: STATUS_COLORS[doc.status] || '#95a5a6' }} />
                {doc.status.replace(/_/g, ' ')}
              </div>
              {doc.expiryDate && (
                <div className={`doc-expiry ${doc.daysUntilExpiry !== undefined && doc.daysUntilExpiry <= 30 ? 'expiring-soon' : ''}`}>
                  Expires {new Date(doc.expiryDate).toLocaleDateString()}
                </div>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

