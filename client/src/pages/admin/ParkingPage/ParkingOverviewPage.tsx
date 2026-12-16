import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useGetUnitsQuery, type UnitListItem } from '../../../store/api/unitsApi';
import {
  useGetParkingTypesQuery,
  useGetOccupancyQuery, useGetZonesQuery, useCreateZoneMutation, useUpdateZoneMutation, useDeleteZoneMutation,
  useGetSlotsQuery, useBulkCreateSlotsMutation, useUpdateSlotMutation, useDeleteSlotMutation,
  useGetOccupancyAllQuery, useGetZonesAllQuery, useGetSlotsAllQuery,
  type ParkingZone, type ParkingSlot, type ParkingUnitType,
} from '../../../store/api/parkingApi';
import { Car, Trash2, ChevronLeft, ChevronRight, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import './ParkingPage.css';

const STATUS_COLORS: Record<string, string> = {
  available: '#10b981',
  allocated: '#3b82f6',
  visitor: '#f59e0b',
  blocked: '#ef4444',
  maintenance: '#64748b',
};

const STATUS_LABELS: Record<string, string> = {
  available: 'Available',
  allocated: 'Allocated',
  visitor: 'Visitor',
  blocked: 'Blocked',
  maintenance: 'Maintenance',
};

const ZONE_TYPES = [
  { value: 'covered', label: 'Covered' },
  { value: 'open', label: 'Open' },
  { value: 'rooftop', label: 'Rooftop' },
  { value: 'basement', label: 'Basement' },
  { value: 'multi_level', label: 'Multi Level' },
];

function formatLabel(val?: string | null) {
  if (!val) return '—';
  return val.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatMoney(amount: string | number | null | undefined, _currency?: string) {
  if (amount == null || amount === '') return '—';
  const num = Number(amount);
  if (Number.isNaN(num)) return '—';
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getFloorLabel(u: { floorLabel: string | null; floorNumber: number | null }) {
  if (u.floorLabel && u.floorLabel.trim()) return u.floorLabel.trim();
  if (u.floorNumber != null) return `Floor ${u.floorNumber}`;
  return '-';
}

export default function ParkingOverviewPage() {
  const navigate = useNavigate();
  const [parkingType, setParkingType] = useState('');
  const [floor, setFloor] = useState('');
  const [unitId, setUnitId] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'slots' | 'zones'>('overview');
  const [showBulkSlots, setShowBulkSlots] = useState(false);
  const [showCreateZone, setShowCreateZone] = useState(false);

  const selectedProperty = useSelectedPropertyFilter();
  const propertyLocked = !!selectedProperty;

  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const activePropertyObj = scopeData?.data.find((p) => p.id === selectedProperty);
  const propertyCurrency = activePropertyObj?.currency || '';

  // Reset downstream filters whenever the active property changes.
  useEffect(() => {
    setParkingType('');
    setFloor('');
    setUnitId('');
    setShowBulkSlots(false);
    setShowCreateZone(false);
  }, [selectedProperty]);

  const { currentData: typesData, isFetching: isFetchingTypes } = useGetParkingTypesQuery(selectedProperty, {
    skip: !selectedProperty,
    refetchOnMountOrArgChange: true,
  });
  const parkingTypes = typesData?.data || [];
  const selectedType = parkingType || parkingTypes[0]?.code || '';
  const selectedTypeName = parkingTypes.find((t) => t.code === selectedType)?.name || selectedType;

  const { currentData: parkUnitsData, isFetching: isFetchingUnits } = useGetUnitsQuery(
    { propertyId: selectedProperty, unitType: selectedType, limit: 100 },
    { skip: !selectedProperty || !selectedType, refetchOnMountOrArgChange: true },
  );
  const parkUnits = parkUnitsData?.data || [];

  const floorOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of parkUnits) {
      const label = getFloorLabel(u);
      const num = u.floorNumber ?? Number.MAX_SAFE_INTEGER;
      if (!map.has(label) || num < map.get(label)!) {
        map.set(label, num);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label);
  }, [parkUnits]);

  const selectedFloor = floor && floorOptions.includes(floor) ? floor : (floorOptions[0] || '');

  const filteredUnits = useMemo(
    () => (selectedFloor ? parkUnits.filter((u) => getFloorLabel(u) === selectedFloor) : parkUnits),
    [parkUnits, selectedFloor],
  );

  const selectedUnit =
    unitId && filteredUnits.some((u) => u.id === unitId) ? unitId : (filteredUnits[0]?.id || '');

  const handleTypeChange = (type: string) => {
    setParkingType(type);
    setFloor('');
    setUnitId('');
  };

  const handleFloorChange = (fl: string) => {
    setFloor(fl);
    setUnitId('');
  };

  const scopeReady = !!(selectedProperty && selectedType && selectedUnit);
  const isAllPropertiesMode = !propertyLocked && !selectedProperty;

  const scopeControls = useMemo<ParkingScopeControls | undefined>(() => {
    if (!selectedProperty || parkingTypes.length === 0) return undefined;
    const fields: FilterFieldDef[] = [
      {
        key: 'parkingType',
        label: 'Parking Type',
        options: parkingTypes.map((t: ParkingUnitType) => ({ value: t.code, label: t.name })),
      },
      ...(floorOptions.length > 0
        ? [{
            key: 'floor',
            label: 'Floor',
            options: floorOptions.map((fl) => ({ value: fl, label: fl })),
          }]
        : []),
      ...(filteredUnits.length > 0
        ? [{
            key: 'unitId',
            label: 'Unit',
            options: filteredUnits.map((u: UnitListItem) => ({ value: u.id, label: u.unitNumber })),
          }]
        : []),
    ];
    return {
      fields,
      values: {
        parkingType: selectedType,
        floor: selectedFloor,
        unitId: selectedUnit,
      },
      onChange: (key: string, value: string) => {
        if (key === 'parkingType') handleTypeChange(value);
        else if (key === 'floor') handleFloorChange(value);
        else if (key === 'unitId') setUnitId(value);
      },
      onReset: () => {
        setParkingType('');
        setFloor('');
        setUnitId('');
      },
    };
  }, [selectedProperty, parkingTypes, floorOptions, filteredUnits, selectedType, selectedFloor, selectedUnit]);

  const { data: occAllCountData, isFetching: isFetchingOccAll } = useGetOccupancyAllQuery(undefined, {
    skip: !isAllPropertiesMode || activeTab === 'zones',
  });
  const { data: zonesAllCountData, isFetching: isFetchingZonesAll } = useGetZonesAllQuery(undefined, {
    skip: !isAllPropertiesMode || activeTab !== 'zones',
  });
  const { data: occCountData, isFetching: isFetchingOcc } = useGetOccupancyQuery(
    { propertyId: selectedProperty, unitId: selectedUnit },
    { skip: !scopeReady || activeTab === 'zones' },
  );
  const { data: zonesCountData, isFetching: isFetchingZones } = useGetZonesQuery(
    { propertyId: selectedProperty, unitId: selectedUnit },
    { skip: !scopeReady || activeTab !== 'zones' },
  );

  const headerCountLoading = isAllPropertiesMode
    ? (activeTab === 'zones' ? (isFetchingZonesAll && !zonesAllCountData) : (isFetchingOccAll && !occAllCountData))
    : selectedProperty
      ? (isFetchingTypes || isFetchingUnits || (scopeReady && (activeTab === 'zones' ? (isFetchingZones && !zonesCountData) : (isFetchingOcc && !occCountData))))
      : false;

  const headerTotalCount = isAllPropertiesMode
    ? (activeTab === 'zones' ? (zonesAllCountData?.data?.length ?? 0) : (occAllCountData?.data?.total ?? 0))
    : scopeReady
      ? (activeTab === 'zones' ? (zonesCountData?.data?.length ?? 0) : (occCountData?.data?.total ?? 0))
      : 0;

  return (
    <div className="parking-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Car size={22} />
          </div>
          <div>
            <h1>Parking Management</h1>
            <p>
              {headerCountLoading ? (
                <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
              ) : (
                `${headerTotalCount} total`
              )}
            </p>
          </div>
        </div>

        <div className="pms-action-bar">
          {scopeReady && activeTab === 'slots' && (
            <PermissionGuard permission="parking-overview.write">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setShowBulkSlots(true)}
              >
                New
              </button>
            </PermissionGuard>
          )}
          {scopeReady && activeTab === 'zones' && (
            <PermissionGuard permission="parking-overview.write">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setShowCreateZone(true)}
              >
                New
              </button>
            </PermissionGuard>
          )}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      {/* Tabs (User Management Style) */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => { setActiveTab('overview'); setShowBulkSlots(false); setShowCreateZone(false); }}
        >
          Overview
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'slots' ? 'active' : ''}`}
          onClick={() => { setActiveTab('slots'); setShowCreateZone(false); }}
        >
          Slots
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'zones' ? 'active' : ''}`}
          onClick={() => { setActiveTab('zones'); setShowBulkSlots(false); }}
        >
          Zones
        </button>
      </div>

      {/* "All Properties" — combined, read-only view across every property in scope. */}
      {!propertyLocked && !selectedProperty && activeTab === 'overview' && <OccupancyOverviewAll />}
      {!propertyLocked && !selectedProperty && activeTab === 'slots' && <SlotsManagerAll />}
      {!propertyLocked && !selectedProperty && activeTab === 'zones' && <ZonesManagerAll />}

      {/* Scoped Property Views */}
      {scopeReady && activeTab === 'overview' && (
        <OccupancyOverview
          propertyId={selectedProperty}
          unitId={selectedUnit}
          scopeControls={scopeControls}
        />
      )}
      {scopeReady && activeTab === 'slots' && (
        <SlotsManager
          propertyId={selectedProperty}
          unitId={selectedUnit}
          currency={propertyCurrency}
          showBulk={showBulkSlots}
          onCloseBulk={() => setShowBulkSlots(false)}
          scopeControls={scopeControls}
        />
      )}
      {scopeReady && activeTab === 'zones' && (
        <ZonesManager
          propertyId={selectedProperty}
          unitId={selectedUnit}
          showCreate={showCreateZone}
          onCloseCreate={() => setShowCreateZone(false)}
          scopeControls={scopeControls}
        />
      )}

      {/* Empty Scope States */}
      {propertyLocked && !selectedProperty && (
        <div className="pk-empty-state">
          <Car size={32} />
          <p>Select a property to manage parking.</p>
        </div>
      )}
      {selectedProperty && !selectedType && (
        <div className="pk-empty-state">
          <Car size={32} />
          <p>No parking units configured for this property yet.</p>
        </div>
      )}
      {selectedProperty && selectedType && !selectedUnit && (
        <div className="pk-empty-state">
          <Car size={32} />
          <p>No units found for type "{selectedTypeName}" yet.</p>
        </div>
      )}
    </div>
  );
}

// ── Occupancy Overview ─────────────────────────

interface ParkingScopeControls {
  fields: FilterFieldDef[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onReset: () => void;
}

interface OccupancyBreakdownGroup {
  id: string;
  name: string;
  badge?: string | null;
  allocated?: number;
  visitor?: number;
  available?: number;
  total?: number;
}

function OccupancyDashboard({
  occ,
  entityColumnLabel,
  badgeColumnLabel,
  groups,
  emptyMessage,
  scopeControls,
}: {
  occ: {
    total: number;
    available: number;
    allocated: number;
    visitor: number;
    blocked: number;
    maintenance: number;
    occupancyRate: number;
  };
  entityColumnLabel: string;
  badgeColumnLabel: string;
  groups: OccupancyBreakdownGroup[];
  emptyMessage: string;
  scopeControls?: ParkingScopeControls;
}) {
  const [search, setSearch] = useState('');
  const inUse = occ.allocated + occ.visitor;
  const totalForBar = Math.max(occ.total, 1);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) =>
      g.name.toLowerCase().includes(q) ||
      (g.badge || '').toLowerCase().includes(q) ||
      formatLabel(g.badge).toLowerCase().includes(q),
    );
  }, [groups, search]);

  const segments = [
    { key: 'allocated', label: 'Allocated', color: STATUS_COLORS.allocated, value: occ.allocated },
    { key: 'visitor', label: 'Visitor', color: STATUS_COLORS.visitor, value: occ.visitor },
    { key: 'blocked', label: 'Blocked', color: STATUS_COLORS.blocked, value: occ.blocked },
    { key: 'maintenance', label: 'Maintenance', color: STATUS_COLORS.maintenance, value: occ.maintenance },
    { key: 'available', label: 'Available', color: STATUS_COLORS.available, value: occ.available },
  ];

  return (
    <div className="pk-overview">
      {/* Standard Search & Filter Row */}
      <div className="pk-toolbar" style={{ marginBottom: 0 }}>
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        {scopeControls && (
          <AddFilterBar
            fields={scopeControls.fields}
            values={scopeControls.values}
            onChange={scopeControls.onChange}
            onClearAll={scopeControls.onReset}
          />
        )}
      </div>

      {/* Unified Occupancy Hero Card */}
      <div className="pk-overview-hero">
        <div className="pk-hero-top">
          <div className="pk-hero-rate">
            <span className="pk-hero-eyebrow">Overall Occupancy</span>
            <div className="pk-hero-rate-row">
              <span className="pk-hero-pct">{occ.occupancyRate}%</span>
              <span className="pk-hero-sub">
                {inUse.toLocaleString()} of {occ.total.toLocaleString()} slots in use
              </span>
            </div>
          </div>

          <div className="pk-metric-strip">
            <div className="pk-metric">
              <span className="pk-metric-val">{occ.total.toLocaleString()}</span>
              <span className="pk-metric-lbl">Total Slots</span>
            </div>
            <div className="pk-metric">
              <span className="pk-metric-val" style={{ color: STATUS_COLORS.available }}>{occ.available.toLocaleString()}</span>
              <span className="pk-metric-lbl"><i className="pk-dot" style={{ background: STATUS_COLORS.available }} />Available</span>
            </div>
            <div className="pk-metric">
              <span className="pk-metric-val" style={{ color: STATUS_COLORS.allocated }}>{occ.allocated.toLocaleString()}</span>
              <span className="pk-metric-lbl"><i className="pk-dot" style={{ background: STATUS_COLORS.allocated }} />Allocated</span>
            </div>
            <div className="pk-metric">
              <span className="pk-metric-val" style={{ color: STATUS_COLORS.visitor }}>{occ.visitor.toLocaleString()}</span>
              <span className="pk-metric-lbl"><i className="pk-dot" style={{ background: STATUS_COLORS.visitor }} />Visitor</span>
            </div>
            {occ.blocked > 0 && (
              <div className="pk-metric">
                <span className="pk-metric-val" style={{ color: STATUS_COLORS.blocked }}>{occ.blocked.toLocaleString()}</span>
                <span className="pk-metric-lbl"><i className="pk-dot" style={{ background: STATUS_COLORS.blocked }} />Blocked</span>
              </div>
            )}
            {occ.maintenance > 0 && (
              <div className="pk-metric">
                <span className="pk-metric-val" style={{ color: STATUS_COLORS.maintenance }}>{occ.maintenance.toLocaleString()}</span>
                <span className="pk-metric-lbl"><i className="pk-dot" style={{ background: STATUS_COLORS.maintenance }} />Maintenance</span>
              </div>
            )}
          </div>
        </div>

        {/* Full-width Segmented Occupancy Bar */}
        <div className="pk-progress-track" role="img" aria-label={`Occupancy ${occ.occupancyRate}%`}>
          {occ.total > 0 && segments.map((s) =>
            s.value > 0 ? (
              <div
                key={s.key}
                className="pk-progress-seg"
                style={{ width: `${(s.value / totalForBar) * 100}%`, background: s.color }}
                title={`${s.label}: ${s.value}`}
              />
            ) : null,
          )}
        </div>
      </div>

      {/* Breakdown Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                <th>{entityColumnLabel}</th>
                <th>{badgeColumnLabel}</th>
                <th style={{ minWidth: 180 }}>Utilization</th>
                <th className="text-right">Available</th>
                <th className="text-right">Allocated</th>
                <th className="text-right">Visitor</th>
                <th className="text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {filteredGroups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="billing-empty">
                    {search.trim() ? `No ${entityColumnLabel.toLowerCase()}s match "${search.trim()}"` : emptyMessage}
                  </td>
                </tr>
              ) : (
                filteredGroups.map((g) => {
                  const allocated = g.allocated || 0;
                  const visitor = g.visitor || 0;
                  const available = g.available || 0;
                  const total = g.total || 0;
                  const safeTotal = Math.max(total, 1);
                  const pct = total > 0 ? Math.round(((allocated + visitor) / total) * 100) : 0;
                  return (
                    <tr key={g.id}>
                      <td><span className="cell-primary">{g.name}</span></td>
                      <td>
                        {g.badge
                          ? <span className="pk-type-chip">{formatLabel(g.badge)}</span>
                          : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                      </td>
                      <td>
                        <div className="pk-util-cell">
                          <div className="pk-util-track">
                            {allocated > 0 && (
                              <div className="pk-util-seg" style={{ width: `${(allocated / safeTotal) * 100}%`, background: STATUS_COLORS.allocated }} />
                            )}
                            {visitor > 0 && (
                              <div className="pk-util-seg" style={{ width: `${(visitor / safeTotal) * 100}%`, background: STATUS_COLORS.visitor }} />
                            )}
                            {available > 0 && (
                              <div className="pk-util-seg" style={{ width: `${(available / safeTotal) * 100}%`, background: STATUS_COLORS.available, opacity: 0.3 }} />
                            )}
                          </div>
                          <span className="pk-util-pct">{pct}%</span>
                        </div>
                      </td>
                      <td className="text-right"><span className="cell-mono" style={{ color: STATUS_COLORS.available, fontWeight: 600 }}>{available}</span></td>
                      <td className="text-right"><span className="cell-mono" style={{ color: STATUS_COLORS.allocated, fontWeight: 600 }}>{allocated}</span></td>
                      <td className="text-right"><span className="cell-mono" style={{ color: STATUS_COLORS.visitor, fontWeight: 600 }}>{visitor}</span></td>
                      <td className="text-right"><span className="cell-mono" style={{ fontWeight: 700 }}>{total}</span></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>
    </div>
  );
}

function OccupancyOverview({
  propertyId,
  unitId,
  scopeControls,
}: {
  propertyId: string;
  unitId: string;
  scopeControls?: ParkingScopeControls;
}) {
  const { data } = useGetOccupancyQuery({ propertyId, unitId }, { refetchOnMountOrArgChange: true });
  const occ = data?.data;
  if (!occ) {
    return (
      <div className="billing-table-wrap">
        <table className="billing-table"><tbody><TableSkeletonRows columns={7} rows={4} /></tbody></table>
      </div>
    );
  }

  return (
    <OccupancyDashboard
      occ={occ}
      entityColumnLabel="Zone"
      badgeColumnLabel="Type"
      groups={occ.byZone.map((z: any) => ({ ...z, badge: z.zoneType }))}
      emptyMessage="No zones configured for this unit yet."
      scopeControls={scopeControls}
    />
  );
}

function OccupancyOverviewAll() {
  const { data } = useGetOccupancyAllQuery(undefined, { refetchOnMountOrArgChange: true });
  const occ = data?.data;
  if (!occ) {
    return (
      <div className="billing-table-wrap">
        <table className="billing-table"><tbody><TableSkeletonRows columns={7} rows={4} /></tbody></table>
      </div>
    );
  }

  return (
    <OccupancyDashboard
      occ={occ}
      entityColumnLabel="Property"
      badgeColumnLabel="Code"
      groups={occ.byProperty.map((p) => ({ ...p, badge: p.code }))}
      emptyMessage="No parking configured across properties yet."
    />
  );
}

// ── Slots Manager ──────────────────────────────

function SlotsManager({
  propertyId,
  unitId,
  currency,
  showBulk,
  onCloseBulk,
  scopeControls,
}: {
  propertyId: string;
  unitId: string;
  currency?: string;
  showBulk: boolean;
  onCloseBulk: () => void;
  scopeControls?: ParkingScopeControls;
}) {
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [editingSlot, setEditingSlot] = useState<ParkingSlot | null>(null);
  const [deletingSlot, setDeletingSlot] = useState<ParkingSlot | null>(null);
  const [sortState, setSortState] = useState<SortState<'slotNumber' | 'zone' | 'monthlyRate'> | null>(null);
  const handleToggleSort = (field: 'slotNumber' | 'zone' | 'monthlyRate') => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  useEffect(() => {
    setPage(1);
    setZoneFilter('');
  }, [propertyId, unitId]);

  const { data: zonesData } = useGetZonesQuery({ propertyId, unitId }, { refetchOnMountOrArgChange: true });
  const { data, isLoading } = useGetSlotsQuery(
    { propertyId, unitId, zoneId: zoneFilter || undefined, status: statusFilter || undefined, page, limit: pageSize },
    { refetchOnMountOrArgChange: true },
  );
  const [bulkCreate] = useBulkCreateSlotsMutation();
  const [updateSlot] = useUpdateSlotMutation();
  const [deleteSlot, { isLoading: isDeleting }] = useDeleteSlotMutation();

  const zones = zonesData?.data || [];
  const rawSlots = data?.data || [];
  const meta = data?.meta;

  const slots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? rawSlots
      : rawSlots.filter((s) =>
          s.slotNumber.toLowerCase().includes(q) ||
          (s.zone?.name || '').toLowerCase().includes(q) ||
          (s.slotType || '').toLowerCase().includes(q),
        );
    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortState.field === 'slotNumber') {
        return (a.slotNumber || '').localeCompare(b.slotNumber || '', undefined, { numeric: true }) * dir;
      }
      if (sortState.field === 'zone') {
        return (a.zone?.name || '').localeCompare(b.zone?.name || '') * dir;
      }
      return ((Number(a.monthlyRate) || 0) - (Number(b.monthlyRate) || 0)) * dir;
    });
  }, [rawSlots, search, sortState]);

  const slotFilterFields = useMemo<FilterFieldDef[]>(() => [
    ...(scopeControls?.fields ?? []),
    {
      key: 'zoneId',
      label: 'Zone',
      options: zones.map((z: ParkingZone) => ({ value: z.id, label: z.name })),
    },
    {
      key: 'status',
      label: 'Status',
      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
    },
  ], [scopeControls?.fields, zones]);

  const hasFilters = !!search.trim() || !!zoneFilter || !!statusFilter;

  const handleBulkCreate = async (form: Record<string, unknown>) => {
    try {
      const result = await bulkCreate({ propertyId, data: { ...form, unitId } }).unwrap();
      const { created, total, duplicates } = result.data;
      if (duplicates?.length) {
        toast.error(`Skipped ${duplicates.length} duplicate slot${duplicates.length > 1 ? 's' : ''}: ${duplicates.join(', ')}`);
      }
      if (created > 0) toast.success(`Created ${created} of ${total} slots`);
      if (created > 0 || !duplicates?.length) onCloseBulk();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleUpdateSlot = async (form: Record<string, unknown>) => {
    if (!editingSlot) return;
    try {
      await updateSlot({ propertyId, id: editingSlot.id, data: form }).unwrap();
      toast.success('Slot updated');
      setEditingSlot(null);
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleDeleteSlot = async () => {
    if (!deletingSlot) return;
    try {
      await deleteSlot({ propertyId, id: deletingSlot.id }).unwrap();
      toast.success('Slot deleted');
      setDeletingSlot(null);
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const slotInUse = (slot: ParkingSlot) => slot.status === 'allocated' || slot.status === 'visitor';

  return (
    <div>
      {/* Search & Filter Toolbar */}
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={slotFilterFields}
          values={{
            ...(scopeControls?.values ?? {}),
            zoneId: zoneFilter,
            status: statusFilter,
          }}
          onChange={(key, value) => {
            if (key === 'zoneId') { setZoneFilter(value); setPage(1); }
            else if (key === 'status') { setStatusFilter(value); setPage(1); }
            else scopeControls?.onChange(key, value);
          }}
          onClearAll={() => {
            scopeControls?.onReset();
            setZoneFilter('');
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {/* Standard PMS Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table pk-table">
            <thead>
              <tr>
                <th style={{ width: '18%' }} aria-sort={getAriaSort(sortState?.field === 'slotNumber' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Slot #"
                    order={sortState?.field === 'slotNumber' ? sortState.order : null}
                    onClick={() => handleToggleSort('slotNumber')}
                  />
                </th>
                <th style={{ width: '24%' }} aria-sort={getAriaSort(sortState?.field === 'zone' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Zone"
                    order={sortState?.field === 'zone' ? sortState.order : null}
                    onClick={() => handleToggleSort('zone')}
                  />
                </th>
                <th style={{ width: '16%' }}>Type</th>
                <th style={{ width: '16%', textAlign: 'center' }}>Status</th>
                <th className="text-right" style={{ width: '18%' }} aria-sort={getAriaSort(sortState?.field === 'monthlyRate' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Monthly Rate"
                    order={sortState?.field === 'monthlyRate' ? sortState.order : null}
                    onClick={() => handleToggleSort('monthlyRate')}
                    kind="number"
                    align="right"
                  />
                </th>
                <th style={{ width: 56, textAlign: 'right' }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={6} />
              ) : slots.length === 0 ? (
                <tr>
                  <td colSpan={6} className="billing-empty">
                    No parking slots found{hasFilters ? ' — try clearing filters' : ''}
                  </td>
                </tr>
              ) : (
                slots.map((slot: ParkingSlot) => {
                  const statusColor = STATUS_COLORS[slot.status] || '#64748b';
                  const inUse = slotInUse(slot);
                  return (
                    <tr key={slot.id}>
                      <td>
                        {inUse ? (
                          <span className="cell-primary" title={`Slot is ${slot.status} — cannot edit`}>
                            {slot.slotNumber}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="cell-primary user-name-link"
                            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                            onClick={() => setEditingSlot(slot)}
                          >
                            {slot.slotNumber}
                          </button>
                        )}
                      </td>
                      <td style={{ color: 'var(--text-secondary)' }}>{slot.zone?.name || '—'}</td>
                      <td><span className="pk-type-chip">{formatLabel(slot.slotType)}</span></td>
                      <td style={{ textAlign: 'center' }}>
                        <span className="slot-status-badge" style={{ background: `${statusColor}18`, color: statusColor }}>
                          {STATUS_LABELS[slot.status] || formatLabel(slot.status)}
                        </span>
                      </td>
                      <td className="text-right">
                        <span className="cell-mono">{formatMoney(slot.monthlyRate, currency)}</span>
                      </td>
                      <td>
                        <PermissionGuard permission="parking-overview.write">
                          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="btn-icon-sm btn-icon-danger"
                              title={inUse ? `Slot is ${slot.status} — cannot delete` : 'Delete slot'}
                              disabled={inUse}
                              onClick={() => setDeletingSlot(slot)}
                            ><Trash2 size={14} /></button>
                          </div>
                        </PermissionGuard>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {meta && meta.total > 25 && (
          <div className="parking-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {Math.max(meta.totalPages, 1)}</span>
              <button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {showBulk && <BulkCreateModal zones={zones} onClose={onCloseBulk} onSubmit={handleBulkCreate} />}
      {editingSlot && (
        <EditSlotModal slot={editingSlot} zones={zones} onClose={() => setEditingSlot(null)} onSubmit={handleUpdateSlot} />
      )}
      {deletingSlot && (
        <ConfirmDeleteModal
          title="Delete Slot"
          message={`Delete slot '${deletingSlot.slotNumber}'? This cannot be undone.`}
          isLoading={isDeleting}
          onClose={() => setDeletingSlot(null)}
          onConfirm={handleDeleteSlot}
        />
      )}
    </div>
  );
}

// ── Slots Manager — All Properties (combined, read-only) ─

const SLOTS_ALL_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
  },
];

function SlotsManagerAll() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [sortState, setSortState] = useState<SortState<'slotNumber' | 'zone' | 'monthlyRate'> | null>(null);
  const handleToggleSort = (field: 'slotNumber' | 'zone' | 'monthlyRate') => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const { data, isLoading } = useGetSlotsAllQuery(
    { status: statusFilter || undefined, page, limit: pageSize },
    { refetchOnMountOrArgChange: true },
  );

  const rawSlots = data?.data || [];
  const meta = data?.meta;

  const slots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? rawSlots
      : rawSlots.filter((s) =>
          s.slotNumber.toLowerCase().includes(q) ||
          (s.property?.name || '').toLowerCase().includes(q) ||
          (s.zone?.name || '').toLowerCase().includes(q),
        );
    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortState.field === 'slotNumber') {
        return (a.slotNumber || '').localeCompare(b.slotNumber || '', undefined, { numeric: true }) * dir;
      }
      if (sortState.field === 'zone') {
        return (a.zone?.name || '').localeCompare(b.zone?.name || '') * dir;
      }
      return ((Number(a.monthlyRate) || 0) - (Number(b.monthlyRate) || 0)) * dir;
    });
  }, [rawSlots, search, sortState]);

  const hasFilters = !!search.trim() || !!statusFilter;

  return (
    <div>
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={SLOTS_ALL_FILTER_FIELDS}
          values={{ status: statusFilter }}
          onChange={(key, value) => {
            if (key === 'status') { setStatusFilter(value); setPage(1); }
          }}
          onClearAll={() => { setStatusFilter(''); setPage(1); }}
        />
        <span className="pk-readonly-hint">Select a property to add or edit slots</span>
      </div>

      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table pk-table">
            <thead>
              <tr>
                <th style={{ width: '18%' }} aria-sort={getAriaSort(sortState?.field === 'slotNumber' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Slot #"
                    order={sortState?.field === 'slotNumber' ? sortState.order : null}
                    onClick={() => handleToggleSort('slotNumber')}
                  />
                </th>
                <th style={{ width: '24%' }}>Property</th>
                <th style={{ width: '22%' }} aria-sort={getAriaSort(sortState?.field === 'zone' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Zone"
                    order={sortState?.field === 'zone' ? sortState.order : null}
                    onClick={() => handleToggleSort('zone')}
                  />
                </th>
                <th style={{ width: '16%', textAlign: 'center' }}>Status</th>
                <th className="text-right" style={{ width: '20%' }} aria-sort={getAriaSort(sortState?.field === 'monthlyRate' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Monthly Rate"
                    order={sortState?.field === 'monthlyRate' ? sortState.order : null}
                    onClick={() => handleToggleSort('monthlyRate')}
                    kind="number"
                    align="right"
                  />
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={5} />
              ) : slots.length === 0 ? (
                <tr>
                  <td colSpan={5} className="billing-empty">
                    No parking slots found{hasFilters ? ' — try clearing filters' : ''}
                  </td>
                </tr>
              ) : (
                slots.map((slot) => {
                  const statusColor = STATUS_COLORS[slot.status] || '#64748b';
                  return (
                    <tr key={slot.id}>
                      <td><span className="cell-primary">{slot.slotNumber}</span></td>
                      <td style={{ color: 'var(--text-secondary)' }}>{slot.property?.name || '—'}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{slot.zone?.name || '—'}</td>
                      <td style={{ textAlign: 'center' }}>
                        <span className="slot-status-badge" style={{ background: `${statusColor}18`, color: statusColor }}>
                          {STATUS_LABELS[slot.status] || formatLabel(slot.status)}
                        </span>
                      </td>
                      <td className="text-right">
                        <span className="cell-mono">{formatMoney(slot.monthlyRate)}</span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {meta && meta.total > 25 && (
          <div className="parking-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {Math.max(meta.totalPages, 1)}</span>
              <button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Zones Manager ──────────────────────────────

function ZonesManager({
  propertyId,
  unitId,
  showCreate,
  onCloseCreate,
  scopeControls,
}: {
  propertyId: string;
  unitId: string;
  showCreate: boolean;
  onCloseCreate: () => void;
  scopeControls?: ParkingScopeControls;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const { data, isLoading } = useGetZonesQuery({ propertyId, unitId }, { refetchOnMountOrArgChange: true });
  const [createZone] = useCreateZoneMutation();
  const [updateZone] = useUpdateZoneMutation();
  const [deleteZone, { isLoading: isDeleting }] = useDeleteZoneMutation();
  const [editingZone, setEditingZone] = useState<ParkingZone | null>(null);
  const [deletingZone, setDeletingZone] = useState<ParkingZone | null>(null);
  const allZones = data?.data || [];

  const zones = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allZones.filter((z) => {
      if (typeFilter && z.zoneType !== typeFilter) return false;
      if (!q) return true;
      return (
        z.name.toLowerCase().includes(q) ||
        (z.code || '').toLowerCase().includes(q) ||
        z.zoneType.toLowerCase().includes(q)
      );
    });
  }, [allZones, search, typeFilter]);

  const zoneFilterFields = useMemo<FilterFieldDef[]>(() => [
    ...(scopeControls?.fields ?? []),
    { key: 'zoneType', label: 'Zone Type', options: ZONE_TYPES },
  ], [scopeControls?.fields]);

  const hasFilters = !!search.trim() || !!typeFilter;

  const handleCreate = async (form: { name: string; code: string; zoneType: string }) => {
    try {
      await createZone({ propertyId, data: { ...form, unitId } }).unwrap();
      toast.success('Zone created');
      onCloseCreate();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleUpdate = async (form: { name: string; code: string; zoneType: string }) => {
    if (!editingZone) return;
    try {
      await updateZone({ propertyId, id: editingZone.id, data: form }).unwrap();
      toast.success('Zone updated');
      setEditingZone(null);
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleDelete = async () => {
    if (!deletingZone) return;
    try {
      await deleteZone({ propertyId, id: deletingZone.id }).unwrap();
      toast.success('Zone deleted');
      setDeletingZone(null);
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <div>
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={zoneFilterFields}
          values={{
            ...(scopeControls?.values ?? {}),
            zoneType: typeFilter,
          }}
          onChange={(key, value) => {
            if (key === 'zoneType') setTypeFilter(value);
            else scopeControls?.onChange(key, value);
          }}
          onClearAll={() => {
            scopeControls?.onReset();
            setTypeFilter('');
          }}
        />
      </div>

      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table pk-table">
            <thead>
              <tr>
                <th style={{ width: '28%' }}>Zone</th>
                <th style={{ width: '14%' }}>Code</th>
                <th style={{ width: '18%' }}>Type</th>
                <th className="text-right" style={{ width: '14%' }}>Slots</th>
                <th style={{ width: '18%', textAlign: 'center' }}>Status</th>
                <th style={{ width: 56, textAlign: 'right' }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={6} />
              ) : zones.length === 0 ? (
                <tr>
                  <td colSpan={6} className="billing-empty">
                    {hasFilters ? 'No zones match your filters' : 'No zones yet — click New to create one.'}
                  </td>
                </tr>
              ) : (
                zones.map((z: ParkingZone) => (
                  <tr key={z.id}>
                    <td>
                      <button
                        type="button"
                        className="cell-primary user-name-link"
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => setEditingZone(z)}
                      >
                        {z.name}
                      </button>
                    </td>
                    <td><span className="cell-mono">{z.code || '—'}</span></td>
                    <td><span className="pk-type-chip">{formatLabel(z.zoneType)}</span></td>
                    <td className="text-right"><span className="cell-mono">{z._count.slots}</span></td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`status-badge ${z.isActive ? 'active' : 'inactive'}`}>
                        {z.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <PermissionGuard permission="parking-overview.write">
                        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn-icon-sm btn-icon-danger"
                            title={z._count.slots > 0 ? `Zone has ${z._count.slots} slot(s) — cannot delete` : 'Delete zone'}
                            disabled={z._count.slots > 0}
                            onClick={() => setDeletingZone(z)}
                          ><Trash2 size={14} /></button>
                        </div>
                      </PermissionGuard>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {showCreate && (
        <CreateZoneModal onClose={onCloseCreate} onSubmit={handleCreate} />
      )}
      {editingZone && (
        <CreateZoneModal zone={editingZone} onClose={() => setEditingZone(null)} onSubmit={handleUpdate} />
      )}
      {deletingZone && (
        <ConfirmDeleteModal
          title="Delete Zone"
          message={`Delete zone '${deletingZone.name}'? This cannot be undone.`}
          isLoading={isDeleting}
          onClose={() => setDeletingZone(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
}

// ── Zones Manager — All Properties (combined, read-only) ─

const ZONES_ALL_FILTER_FIELDS: FilterFieldDef[] = [
  { key: 'zoneType', label: 'Zone Type', options: ZONE_TYPES },
];

function ZonesManagerAll() {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const { data, isLoading } = useGetZonesAllQuery(undefined, { refetchOnMountOrArgChange: true });
  const allZones = data?.data || [];

  const zones = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allZones.filter((z) => {
      if (typeFilter && z.zoneType !== typeFilter) return false;
      if (!q) return true;
      return (
        z.name.toLowerCase().includes(q) ||
        (z.code || '').toLowerCase().includes(q) ||
        (z.property?.name || '').toLowerCase().includes(q) ||
        z.zoneType.toLowerCase().includes(q)
      );
    });
  }, [allZones, search, typeFilter]);

  const hasFilters = !!search.trim() || !!typeFilter;

  return (
    <div>
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={ZONES_ALL_FILTER_FIELDS}
          values={{ zoneType: typeFilter }}
          onChange={(key, value) => {
            if (key === 'zoneType') setTypeFilter(value);
          }}
          onClearAll={() => setTypeFilter('')}
        />
        <span className="pk-readonly-hint">Select a property to add or edit zones</span>
      </div>

      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table pk-table">
            <thead>
              <tr>
                <th style={{ width: '26%' }}>Zone</th>
                <th style={{ width: '26%' }}>Property</th>
                <th style={{ width: '18%' }}>Type</th>
                <th className="text-right" style={{ width: '12%' }}>Slots</th>
                <th style={{ width: '18%', textAlign: 'center' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={5} />
              ) : zones.length === 0 ? (
                <tr>
                  <td colSpan={5} className="billing-empty">
                    {hasFilters ? 'No zones match your filters' : 'No zones configured yet.'}
                  </td>
                </tr>
              ) : (
                zones.map((z) => (
                  <tr key={z.id}>
                    <td><span className="cell-primary">{z.name}</span></td>
                    <td style={{ color: 'var(--text-secondary)' }}>{z.property?.name || '—'}</td>
                    <td><span className="pk-type-chip">{formatLabel(z.zoneType)}</span></td>
                    <td className="text-right"><span className="cell-mono">{z._count.slots}</span></td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`status-badge ${z.isActive ? 'active' : 'inactive'}`}>
                        {z.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>
    </div>
  );
}

// ── Modals ─────────────────────────────────────

function BulkCreateModal({ zones, onClose, onSubmit }: {
  zones: ParkingZone[]; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({
    zoneId: '', prefix: '', rangeStart: '1', rangeEnd: '10', monthlyRate: '',
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const previewSlots = [];
  const start = parseInt(form.rangeStart) || 1;
  const end = Math.min(parseInt(form.rangeEnd) || 1, start + 4);
  for (let i = start; i <= end; i++) previewSlots.push(`${form.prefix}${String(i).padStart(3, '0')}`);
  if ((parseInt(form.rangeEnd) || 1) > end) previewSlots.push('…');

  const handleSubmit = () => {
    setHasAttemptedSubmit(true);
    if (!form.prefix.trim()) return;
    onSubmit({
      zoneId: form.zoneId || undefined,
      prefix: form.prefix,
      rangeStart: parseInt(form.rangeStart),
      rangeEnd: parseInt(form.rangeEnd),
      monthlyRate: form.monthlyRate ? Number(form.monthlyRate) : undefined,
    });
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Bulk Create Parking Slots</h2>
            <p>Generate numbered parking slots in a range</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-ov-field">
            <label>Zone</label>
            <select className="ud-ov-input" value={form.zoneId} onChange={(e) => set('zoneId', e.target.value)}>
              <option value="">No zone</option>
              {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div className="ud-ov-field">
              <label>Prefix *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.prefix.trim() ? ' input-error' : ''}`}
                value={form.prefix}
                onChange={(e) => set('prefix', e.target.value)}
                placeholder="A-"
              />
              {hasAttemptedSubmit && !form.prefix.trim() && (
                <span className="field-error-text">Prefix is required</span>
              )}
            </div>
            <div className="ud-ov-field">
              <label>From</label>
              <input className="ud-ov-input" type="number" value={form.rangeStart} onChange={(e) => set('rangeStart', e.target.value)} />
            </div>
            <div className="ud-ov-field">
              <label>To</label>
              <input className="ud-ov-input" type="number" value={form.rangeEnd} onChange={(e) => set('rangeEnd', e.target.value)} />
            </div>
          </div>
          <div className="ud-ov-field">
            <label>Monthly Rate</label>
            <input className="ud-ov-input" type="number" value={form.monthlyRate} onChange={(e) => set('monthlyRate', e.target.value)} placeholder="0" />
          </div>
          {form.prefix && (
            <div className="bulk-preview">
              Preview: {previewSlots.join(', ')} ({(parseInt(form.rangeEnd) || 1) - (parseInt(form.rangeStart) || 1) + 1} slots)
            </div>
          )}
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit}>
            Create Slots
          </button>
        </div>
      </div>
    </div>
  );
}

function EditSlotModal({ slot, zones, onClose, onSubmit }: {
  slot: ParkingSlot; zones: ParkingZone[]; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [slotNumber, setSlotNumber] = useState(slot.slotNumber);
  const [zoneId, setZoneId] = useState(slot.zone?.id || '');
  const [slotType, setSlotType] = useState(slot.slotType);
  const [size, setSize] = useState(slot.size);
  const [monthlyRate, setMonthlyRate] = useState(slot.monthlyRate ? String(slot.monthlyRate) : '');
  const [hourlyRate, setHourlyRate] = useState(slot.hourlyRate ? String(slot.hourlyRate) : '');
  const [notes, setNotes] = useState(slot.notes || '');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const handleSubmit = () => {
    setHasAttemptedSubmit(true);
    if (!slotNumber.trim()) return;
    onSubmit({
      slotNumber,
      zoneId: zoneId || null,
      slotType,
      size,
      monthlyRate: monthlyRate ? Number(monthlyRate) : undefined,
      hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
      notes: notes || null,
    });
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Edit Slot</h2>
            <p>Update parking slot details and rates</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Slot Number *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !slotNumber.trim() ? ' input-error' : ''}`}
                value={slotNumber}
                onChange={(e) => setSlotNumber(e.target.value)}
              />
              {hasAttemptedSubmit && !slotNumber.trim() && (
                <span className="field-error-text">Slot number is required</span>
              )}
            </div>
            <div className="ud-ov-field">
              <label>Zone</label>
              <select className="ud-ov-input" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                <option value="">No zone</option>
                {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
              </select>
            </div>
          </div>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Slot Type</label>
              <select className="ud-ov-input" value={slotType} onChange={(e) => setSlotType(e.target.value)}>
                <option value="standard">Standard</option>
                <option value="vip">VIP</option>
                <option value="handicap">Handicap</option>
                <option value="ev">EV</option>
                <option value="motorcycle">Motorcycle</option>
                <option value="visitor">Visitor</option>
                <option value="loading">Loading</option>
              </select>
            </div>
            <div className="ud-ov-field">
              <label>Size</label>
              <select className="ud-ov-input" value={size} onChange={(e) => setSize(e.target.value)}>
                <option value="compact">Compact</option>
                <option value="standard">Standard</option>
                <option value="large">Large</option>
              </select>
            </div>
          </div>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Monthly Rate</label>
              <input className="ud-ov-input" type="number" value={monthlyRate} onChange={(e) => setMonthlyRate(e.target.value)} placeholder="0" />
            </div>
            <div className="ud-ov-field">
              <label>Hourly Rate</label>
              <input className="ud-ov-input" type="number" value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} placeholder="0" />
            </div>
          </div>
          <div className="ud-ov-field">
            <label>Notes</label>
            <input className="ud-ov-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDeleteModal({ title, message, isLoading, onClose, onConfirm }: {
  title: string; message: string; isLoading?: boolean; onClose: () => void; onConfirm: () => void;
}) {
  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>{title}</h2>
            <p>This action cannot be undone</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body">
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.84rem', lineHeight: 1.55 }}>{message}</p>
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={isLoading}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={onConfirm} disabled={isLoading}>
            {isLoading ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateZoneModal({ zone, onClose, onSubmit }: { zone?: ParkingZone; onClose: () => void; onSubmit: (data: any) => void }) {
  const [name, setName] = useState(zone?.name || '');
  const [code, setCode] = useState(zone?.code || '');
  const [zoneType, setZoneType] = useState(zone?.zoneType || 'covered');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const handleSubmit = () => {
    setHasAttemptedSubmit(true);
    if (!name.trim()) return;
    onSubmit({ name, code: code || undefined, zoneType });
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>{zone ? 'Edit Parking Zone' : 'New Parking Zone'}</h2>
            <p>{zone ? 'Update zone name, code, and type' : 'Create a parking zone for this unit'}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-ov-field">
            <label>Zone Name *</label>
            <input
              className={`ud-ov-input${hasAttemptedSubmit && !name.trim() ? ' input-error' : ''}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Level B1"
            />
            {hasAttemptedSubmit && !name.trim() && (
              <span className="field-error-text">Zone name is required</span>
            )}
          </div>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Code</label>
              <input className="ud-ov-input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="B1" />
            </div>
            <div className="ud-ov-field">
              <label>Type</label>
              <select className="ud-ov-input" value={zoneType} onChange={(e) => setZoneType(e.target.value)}>
                {ZONE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
          </div>
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit}>
            {zone ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
