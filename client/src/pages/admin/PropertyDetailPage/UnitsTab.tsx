import { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'react-router-dom';
import { useAppSelector, useAppDispatch } from '../../../store';
import {
  selectUnit, setViewMode, selectTower,
  toggleStatusFilter, clearStatusFilter, setSearchQuery, clearFilters,
  setZoomLevel, setBulkCreateOpen,
  setFloorFilter, setUnitTypeFilter,
} from '../../../store/slices/unitsSlice';
import {
  useGetTowersQuery, useGetFloorPlanQuery, useGetUnitsQuery,
  useGetUnitStatsQuery, useDeleteUnitMutation, useCreateUnitMutation, useGetUnitTypesQuery,
  useBulkUpdateUnitStatusMutation, useLazyGetUnitIdsQuery,
} from '../../../store/api/unitsApi';
import { useGetFloorSetupsQuery, useGetPropertyQuery, useGetRentalRateSetupsQuery } from '../../../store/api/propertiesApi';
import { useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import { mallApi } from '../../../store/api/mallApi';
import type { UnitListItem, Tower, FloorPlanMatrix } from '../../../store/api/unitsApi';
import {
  List, Layers, Plus, Search, Building2,
  Zap, Droplets, Wind, X, Grid3x3, ChevronRight, ChevronLeft,
  Filter, Trash2,
  Car, Bike,
} from 'lucide-react';
import toast from 'react-hot-toast';

const SQM_TO_SQFT = 10.7639;
import { UnitDetailDrawer } from './UnitDetailDrawer';
import { BulkCreateModal } from './BulkCreateModal';
import { TowerSidebar } from './TowerSidebar';
import { TowerFormModal } from './TowerFormModal';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { ZONE_OPTIONS } from './zoneOptions';
import { UNIT_LEVEL_OPTIONS } from './unitLevelOptions';
import { preloadUnitPhotosBatch } from '../../../utils/unitPhotoCache';
import { UNIT_STATUSES, UNIT_STATUS_COLOR } from '../../../utils/unitStatus';
import './UnitsTab.css';

/* ── Status config (single source of truth: utils/unitStatus.ts) ── */
const STATUSES = UNIT_STATUSES;
const STATUS_COLOR = UNIT_STATUS_COLOR;

const ZOOM_CELL: Record<string, { w: number; h: number }> = {
  compact: { w: 58, h: 36 },
  normal:  { w: 68, h: 52 },
  large:   { w: 96, h: 76 },
};

/* ── Parking unit helpers ────────────────────────── */
function getParkingStyle(code: string): { color: string; icon: (size: number) => React.ReactNode } {
  const lc = code.toLowerCase();
  if (lc.includes('ev') || lc.includes('electric'))
    return { color: '#34d399', icon: (s) => <Zap size={s} /> };
  if (lc.includes('bike') || lc.includes('bicycle') || lc.includes('cycle'))
    return { color: '#fb923c', icon: (s) => <Bike size={s} /> };
  return { color: '#60a5fa', icon: (s) => <Car size={s} /> };
}

const CELL_TOP_SLOT: Record<string, number> = { compact: 13, normal: 17, large: 23 };

function ParkingCellBadge({ unitType, zoom, statusColor }: { unitType: string; zoom: string; statusColor: string }) {
  const size = CELL_TOP_SLOT[zoom];
  const { icon } = getParkingStyle(unitType);
  return (
    <div className="cell-park-badge" style={{ color: statusColor, height: size }}>
      {icon(size)}
    </div>
  );
}



/* ════════════════════════════════════════════
   Main Tab
   ════════════════════════════════════════════ */
type FloorPlanUnit = FloorPlanMatrix['floors'][number]['units'][number];

export default function UnitsTab() {
  const { id: propertyId } = useParams<{ id: string }>();
  const dispatch = useAppDispatch();
  const confirmDialog = useConfirm();
  const {
    viewMode, selectedTowerId, statusFilter, floorFilter, unitTypeFilter,
    searchQuery, zoomLevel, drawerOpen, selectedUnitId, bulkCreateOpen,
  } = useAppSelector((s) => s.units);

  /* Tower modal: null = closed, 'new' = create, Tower = edit */
  const [towerModal, setTowerModal] = useState<Tower | 'new' | null>(null);
  const canCreateUnit = usePermission('unit.create');
  /* Floor number to pre-fill when opening Add P-Unit from an empty floor slot */
  const [newUnitFloor, setNewUnitFloor] = useState<number | null>(null);


  /* Reset filters when switching to a different property */
  const prevPropertyId = useRef(propertyId);
  useEffect(() => {
    if (propertyId !== prevPropertyId.current) {
      dispatch(clearFilters());
      dispatch(selectTower(null));
      prevPropertyId.current = propertyId;
    }
  }, [propertyId, dispatch]);

  const trimmedSearch = searchQuery.trim();
  const { data: towersData } = useGetTowersQuery(propertyId!);
  const { data: statsData }  = useGetUnitStatsQuery({
    propertyId: propertyId!,
    towerId: selectedTowerId || undefined,
    unitType: unitTypeFilter || undefined,
    floor: floorFilter ?? undefined,
    search: trimmedSearch || undefined,
  });
  const towers = towersData?.data || [];
  const stats  = statsData?.data;

  /* floor-plan data — also kept warm in List view so its floor numbers can feed the Floor filter there */
  const { data: floorPlanData, isLoading: fpLoading } = useGetFloorPlanQuery(
    { propertyId: propertyId!, towerId: selectedTowerId || undefined },
    { skip: viewMode !== 'floor_plan' && viewMode !== 'list' }
  );

  /* list / grid data — send comma-separated statuses for multi-select */
  const statusParam = statusFilter.length > 0 ? statusFilter.join(',') : undefined;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const PAGE_SIZE = viewMode === 'grid' ? 16 : pageSize;

  /* Reset to page 1 whenever the query filters or view (page size) change */
  useEffect(() => {
    setPage(1);
  }, [propertyId, selectedTowerId, statusParam, unitTypeFilter, floorFilter, searchQuery, viewMode, pageSize]);

  /* Multi-select (List view) — persists across pages so "select all" can span the whole filtered
     result set; cleared whenever the filters themselves change (the selection would no longer match). */
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  useEffect(() => {
    setSelectedIds([]);
  }, [propertyId, selectedTowerId, statusParam, unitTypeFilter, floorFilter, searchQuery, viewMode]);
  const toggleSelected = (id: string) =>
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  const [bulkUpdateStatus, { isLoading: bulkUpdating }] = useBulkUpdateUnitStatusMutation();

  /* Bulk status change only ever moves units to Available/Reserved. Selection (and its
     checkboxes) only appear once the user has explicitly filtered to one of those two
     statuses — at the initial, unfiltered view nothing is selectable yet. */
  const eligibleStatuses = statusFilter.filter((s) => s === 'available' || s === 'reserved');
  const hasEligibleStatus = eligibleStatuses.length > 0;
  const selectableStatusParam = eligibleStatuses.join(',') || undefined;

  const { data: listData, isLoading: listLoading } = useGetUnitsQuery(
    {
      propertyId: propertyId!,
      towerId: selectedTowerId || undefined,
      status: statusParam,
      unitType: unitTypeFilter || undefined,
      floor: floorFilter ?? undefined,
      search: trimmedSearch || undefined,
      page,
      limit: PAGE_SIZE,
    },
    { skip: viewMode === 'floor_plan' }
  );
  const meta = listData?.meta;

  useEffect(() => {
    const urls: Array<string | null | undefined> = [];
    if (listData?.data) {
      for (const u of listData.data) {
        if (u.floorPlanUrl) urls.push(u.floorPlanUrl);
      }
    }
    if (floorPlanData?.data?.floors) {
      for (const floor of floorPlanData.data.floors) {
        for (const u of floor.units) {
          if (u.floorPlanUrl) urls.push(u.floorPlanUrl);
        }
      }
    }
    if (urls.length > 0) {
      preloadUnitPhotosBatch(urls);
    }
  }, [listData, floorPlanData]);

  /* "Select all" fetches every id matching the current filters (not just the current page) */
  const [fetchAllUnitIds, { isFetching: selectAllLoading }] = useLazyGetUnitIdsQuery();
  const totalMatching = meta?.total ?? 0;
  const allMatchingSelected = totalMatching > 0 && selectedIds.length === totalMatching;
  const handleToggleSelectAll = async () => {
    if (allMatchingSelected) {
      setSelectedIds([]);
      return;
    }
    if (!hasEligibleStatus) {
      setSelectedIds([]);
      return;
    }
    try {
      const res = await fetchAllUnitIds({
        propertyId: propertyId!,
        towerId: selectedTowerId || undefined,
        status: selectableStatusParam,
        unitType: unitTypeFilter || undefined,
        floor: floorFilter ?? undefined,
        search: trimmedSearch || undefined,
      }).unwrap();
      setSelectedIds(res.data);
    } catch {
      toast.error('Failed to select all units');
    }
  };

  const [deleteUnit] = useDeleteUnitMutation();

  /* filtered floor plan */
  const floors = floorPlanData?.data.floors || [];

  const cellSize = ZOOM_CELL[zoomLevel];
  const hasFilters = statusFilter.length > 0 || !!searchQuery || !!unitTypeFilter || floorFilter !== null;

  /* Floor plan scroll ref for jump buttons */
  const floorScrollRef = useRef<HTMLDivElement>(null);

  /* Floor plan unit tooltip — tracked in state so it can be portaled out of the
     scrollable/transformed cell and positioned to actually fit the viewport. */
  const [hoveredUnit, setHoveredUnit] = useState<{ unit: FloorPlanUnit; rect: DOMRect } | null>(null);

  /* Floor Setup labels + total floors — used to show ALL levels in the floor plan view
     even when a level has no units yet, and to display the configured label (or just
     the number "1", "2", "3" when no label has been configured). */
  const { data: fpFloorSetupsData } = useGetFloorSetupsQuery({ propertyId: propertyId! });
  const { data: fpPropertyData } = useGetPropertyQuery(propertyId!);
  const fpFloorSetups = fpFloorSetupsData?.data || [];
  const fpTotalFloors = fpPropertyData?.data?.totalFloors ?? 0;

  /* Map floorNumber → configured label (only for floors that have a FloorSetup record) */
  const floorSetupLabelMap = useMemo(() => {
    const map = new Map<number, string>();
    fpFloorSetups.forEach((fs) => map.set(fs.floorNumber, fs.floorLabel));
    return map;
  }, [fpFloorSetups]);

  /* All levels 1..totalFloors merged with any unit data from the floor plan query.
     Floors with no units are still included so the building layout is always complete. */
  const allFloors = useMemo(() => {
    const unitFloorMap = new Map(floors.map((f) => [f.floorNumber, f]));
    const maxLevel = Math.max(fpTotalFloors, ...floors.map((f) => f.floorNumber), 0);
    const levels: Array<{ floorNumber: number; floorLabel: string; units: typeof floors[number]['units'] }> = [];
    for (let n = maxLevel; n >= 1; n--) {
      const existing = unitFloorMap.get(n);
      const label = floorSetupLabelMap.get(n) ?? String(n);
      levels.push(existing ? { ...existing, floorLabel: label } : { floorNumber: n, floorLabel: label, units: [] });
    }
    return levels;
  }, [floors, fpTotalFloors, floorSetupLabelMap]);

  /* Distinct floors for the filter dropdown — includes ALL configured levels */
  const distinctFloors = useMemo(() => {
    if (fpTotalFloors > 0) {
      return Array.from({ length: fpTotalFloors }, (_, i) => fpTotalFloors - i);
    }
    return [...new Set(floors.map((f) => f.floorNumber))].sort((a, b) => b - a);
  }, [fpTotalFloors, floors]);

  /* P-Unit types for filter dropdown */
  const { data: unitTypesData } = useGetUnitTypesQuery();
  const unitTypes = unitTypesData?.data || [];

  /* Set of unit type codes that belong to the "parking" category */
  const parkingTypeCodes = useMemo(
    () => new Set(unitTypes.filter((t) => t.category === 'parking').map((t) => t.code)),
    [unitTypes]
  );

  /* Apply floor + unit type + search filters to the full building layout (allFloors), so every
     level always appears; empty floors are hidden only when a unit-level filter is active. */
  const queryLower = searchQuery.trim().toLowerCase();
  const filteredFloors = allFloors
    .map((floor) => ({
      ...floor,
      units: floor.units.filter((u) => {
        if (statusFilter.length > 0 && !statusFilter.includes(u.status)) return false;
        if (unitTypeFilter && u.unitType !== unitTypeFilter) return false;
        if (queryLower && !u.unitNumber.toLowerCase().includes(queryLower)) return false;
        return true;
      }),
    }))
    .filter((f) => {
      if (floorFilter !== null && f.floorNumber !== floorFilter) return false;
      // Hide empty floors only when a unit-level filter (status/type/search) is active
      return f.units.length > 0 || (statusFilter.length === 0 && !unitTypeFilter && !queryLower);
    });

  return (
    <div className="units-tab">

      {/* ── Toolbar ─────────────────────────────── */}
      <div className="ut-toolbar">
        {/* Stats pills — its own row, above search */}
        {stats && (
          <div className="ut-row ut-row-stats">
            <div className="ut-stat-pills">
              <button
                type="button"
                className={`ut-stat-pill ut-total-pill ${statusFilter.length === 0 ? 'active' : ''}`}
                onClick={() => dispatch(clearStatusFilter())}
                title="Show all statuses"
              >
                <span className="usp-count">{stats.total}</span>
                <span className="usp-label">Total</span>
              </button>
              {STATUSES.map((s) => {
                const count = (stats as any)[s.key] ?? 0;
                const isActive = statusFilter.includes(s.key);
                return (
                  <button
                    key={s.key}
                    className={`ut-stat-pill ${isActive ? 'active' : ''}`}
                    style={{ '--sc': s.color } as React.CSSProperties}
                    onClick={() => dispatch(toggleStatusFilter(s.key))}
                    title={`Filter: ${s.label}`}
                  >
                    <span className="usp-dot" />
                    <span className="usp-count">{count}</span>
                    <span className="usp-label">{s.label}</span>
                  </button>
                );
              })}
              {/* Occupancy rate pill */}
              <div className="ut-stat-pill ut-occ-pill">
                <span className="usp-count">{stats.occupancyRate}%</span>
                <span className="usp-label">Occupancy</span>
              </div>
              {hasFilters && (
                <button className="ut-clear-all" onClick={() => dispatch(clearFilters())}>
                  <X size={10} /> Clear
                </button>
              )}
            </div>
          </div>
        )}

        {/* Row 1: search + actions */}
        <div className="ut-row ut-row-top">
          {/* Search */}
          <div className="ut-search">
            <Search size={13} className="ut-search-icon" />
            <input
              placeholder="Search units…"
              value={searchQuery}
              onChange={(e) => dispatch(setSearchQuery(e.target.value))}
            />
            {searchQuery && (
              <button className="ut-clear-x" onClick={() => dispatch(setSearchQuery(''))}>
                <X size={11} />
              </button>
            )}
          </div>

          {/* Filter dropdowns */}
          <div className="ut-filter-dropdowns">
            <div className="ut-filter-select">
              <Filter size={11} />
              <select
                value={unitTypeFilter || ''}
                onChange={(e) => dispatch(setUnitTypeFilter(e.target.value || null))}
              >
                <option value="">All Types</option>
                {['residential', 'commercial', 'storage', 'parking'].map((cat) => (
                  <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)}>
                    {unitTypes.filter((t) => t.category === cat).sort((a, b) => a.name.localeCompare(b.name)).map((t) => (
                      <option key={t.id} value={t.code}>{t.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {distinctFloors.length > 1 && (
              <div className="ut-filter-select">
                <Layers size={11} />
                <select
                  value={floorFilter ?? ''}
                  onChange={(e) => dispatch(setFloorFilter(e.target.value !== '' ? parseInt(e.target.value, 10) : null))}
                >
                  <option value="">All Floors</option>
                  {distinctFloors.map((f) => (
                    <option key={f} value={f}>{floorSetupLabelMap.get(f) ?? String(f)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Right-side controls */}
          <div className="ut-actions">
            {/* Zoom (floor plan only) */}
            {viewMode === 'floor_plan' && (
              <div className="ut-zoom">
                {(['compact', 'normal', 'large'] as const).map((z) => (
                  <button
                    key={z}
                    className={zoomLevel === z ? 'active' : ''}
                    onClick={() => dispatch(setZoomLevel(z))}
                    title={z}
                  >
                    {z === 'compact' ? 'S' : z === 'normal' ? 'M' : 'L'}
                  </button>
                ))}
              </div>
            )}

            {/* View mode toggle */}
            <div className="ut-view-toggle">
              <button
                title="Floor Plan"
                className={viewMode === 'floor_plan' ? 'active' : ''}
                onClick={() => dispatch(setViewMode('floor_plan'))}
              ><Layers size={14} /></button>
              <button
                title="List"
                className={viewMode === 'list' ? 'active' : ''}
                onClick={() => dispatch(setViewMode('list'))}
              ><List size={14} /></button>
              <button
                title="Grid"
                className={viewMode === 'grid' ? 'active' : ''}
                onClick={() => dispatch(setViewMode('grid'))}
              ><Grid3x3 size={14} /></button>
            </div>

            <PermissionGuard permission="unit.create">
              <button className="ut-btn-bulk" onClick={() => dispatch(setBulkCreateOpen(true))}>
                <Layers size={13} /> Bulk Create
              </button>
              <button className="ut-btn-add" onClick={() => dispatch(selectUnit('new'))}>
                <Plus size={14} /> Add P-Unit
              </button>
            </PermissionGuard>
          </div>
        </div>
      </div>

      {/* ── Layout: Sidebar + Content ─────────── */}
      <div className="units-layout">
        {/* Tower sidebar */}
        <TowerSidebar
          propertyId={propertyId!}
          towers={towers}
          selectedTowerId={selectedTowerId}
          onSelect={(id) => dispatch(selectTower(id))}
          onAddTower={() => setTowerModal('new')}
          onEditTower={(tower) => setTowerModal(tower)}
        />

        {/* Main content */}
        <div className="units-main">

          {/* ── Floor Plan ── */}
          {viewMode === 'floor_plan' && (
            fpLoading
              ? <div className="units-loading"><Building2 size={24} /><span>Loading floor plan…</span></div>
              : <div className="floor-plan-view">
                  <div
                    className="floor-plan-scroll"
                    ref={floorScrollRef}
                    onScroll={() => setHoveredUnit(null)}
                  >
                    {filteredFloors.length === 0
                      ? <EmptyState message={hasFilters ? 'No units match the current filters' : 'No units yet — click Add P-Unit to get started'} />
                      : filteredFloors.map((floor) => (
                          <div key={floor.floorNumber} className="floor-row">
                            <div
                              className="floor-label"
                              style={{ fontSize: zoomLevel === 'compact' ? 9 : zoomLevel === 'large' ? 11 : 10 }}
                            >{floor.floorLabel ?? `Floor ${floor.floorNumber}`}</div>
                            <div className="floor-cells">
                              {floor.units.length === 0 ? (
                                <div
                                  className={`floor-empty-placeholder${canCreateUnit ? ' clickable' : ''}`}
                                  style={{ width: cellSize.w, height: cellSize.h }}
                                  onClick={canCreateUnit ? () => { setNewUnitFloor(floor.floorNumber); dispatch(selectUnit('new')); } : undefined}
                                  title={canCreateUnit ? 'Add P-Unit' : undefined}
                                >
                                  <Plus size={zoomLevel === 'compact' ? 12 : zoomLevel === 'large' ? 18 : 15} />
                                </div>
                              ) : floor.units.map((unit) => (
                                <div
                                  key={unit.id}
                                  className={`unit-cell ${selectedUnitId === unit.id ? 'selected' : ''}`}
                                  style={{
                                    width: cellSize.w,
                                    height: cellSize.h,
                                    background: STATUS_COLOR[unit.status] + '1a',
                                    borderColor: selectedUnitId === unit.id
                                      ? '#6c5ce7'
                                      : STATUS_COLOR[unit.status] + '55',
                                  }}
                                  onClick={() => dispatch(selectUnit(unit.id))}
                                  onMouseEnter={(e) => setHoveredUnit({ unit, rect: e.currentTarget.getBoundingClientRect() })}
                                  onMouseLeave={() => setHoveredUnit((cur) => (cur?.unit.id === unit.id ? null : cur))}
                                >
                                  <div className="cell-top-slot" style={{ height: CELL_TOP_SLOT[zoomLevel] }}>
                                    {parkingTypeCodes.has(unit.unitType)
                                      ? <ParkingCellBadge unitType={unit.unitType} zoom={zoomLevel} statusColor={STATUS_COLOR[unit.status]} />
                                      : <div className="cell-dot" style={{ background: STATUS_COLOR[unit.status] }} />
                                    }
                                  </div>
                                  <span
                                    className="cell-num"
                                    style={{ fontSize: zoomLevel === 'compact' ? 8 : zoomLevel === 'large' ? 12 : 10 }}
                                  >
                                    {unit.unitNumber}
                                  </span>
                                  {zoomLevel === 'large' && (
                                    <span className="cell-type">{unit.unitType}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                    }
                  </div>
                  {/* Status + Parking legend */}
                  {filteredFloors.length > 0 && (
                    <div className="floor-legend">
                      {STATUSES.map((s) => (
                        <div key={s.key} className="legend-item">
                          <span className="legend-dot" style={{ background: s.color }} />
                          <span>{s.label}</span>
                        </div>
                      ))}
                      {/* Parking type legend — only shown when parking units are visible */}
                      {filteredFloors.some((f) => f.units.some((u) => parkingTypeCodes.has(u.unitType))) && (
                        <>
                          <span className="floor-legend-divider" />
                          {[...new Set(
                            filteredFloors.flatMap((f) =>
                              f.units.filter((u) => parkingTypeCodes.has(u.unitType)).map((u) => u.unitType)
                            )
                          )].map((code) => {
                            const { color, icon } = getParkingStyle(code);
                            const name = unitTypes.find((t) => t.code === code)?.name || code.replace(/_/g, ' ');
                            return (
                              <div key={code} className="legend-item" style={{ color }}>
                                {icon(13)}
                                <span>{name}</span>
                              </div>
                            );
                          })}
                        </>
                      )}

                    </div>
                  )}
                </div>
          )}

          {/* ── List View ── */}
          {viewMode === 'list' && (
            <div className="unit-list-view">
              <div className="unit-table-wrap">
                {selectedIds.length > 0 && (
                  <BulkStatusBar
                    count={selectedIds.length}
                    total={totalMatching}
                    isLoading={bulkUpdating}
                    mayClearShop={eligibleStatuses.includes('reserved')}
                    onClear={() => setSelectedIds([])}
                    onApply={async (status) => {
                      try {
                        const res = await bulkUpdateStatus({ propertyId: propertyId!, unitIds: selectedIds, status }).unwrap();
                        if (res.data.updated.length > 0) {
                          toast.success(`${res.data.updated.length} unit${res.data.updated.length === 1 ? '' : 's'} updated to ${status.replace(/_/g, ' ')}`);
                        }
                        if (res.data.failed.length > 0) {
                          toast.error(`${res.data.failed.length} unit${res.data.failed.length === 1 ? '' : 's'} could not be updated: ${res.data.failed[0].reason}`);
                        }
                        setSelectedIds([]);
                      } catch (e: any) {
                        toast.error(e?.data?.errors?.[0]?.message || 'Bulk update failed');
                      }
                    }}
                  />
                )}
                <TableScrollWrapper className="tenant-table-scroll">
                  <div className="unit-table-inner">
                    <div className={`ul-header${hasEligibleStatus ? ' with-select' : ''}`}>
                      {hasEligibleStatus && (
                        <input
                          type="checkbox"
                          className="ul-checkbox"
                          checked={allMatchingSelected}
                          disabled={selectAllLoading}
                          ref={(el) => {
                            if (el) el.indeterminate = !allMatchingSelected && selectedIds.length > 0;
                          }}
                          onChange={handleToggleSelectAll}
                          title={allMatchingSelected ? 'Clear selection' : 'Select all matching Available/Reserved units'}
                        />
                      )}
                      <span>P-Unit No.</span>
                      <span>Type</span>
                      <span>Floor</span>
                      <span>Area</span>
                      <span>Status</span>
                      <span>Furnishing</span>
                      <span></span>
                    </div>

                    {listLoading ? (
                      <div className="units-loading"><Building2 size={24} /><span>Loading…</span></div>
                    ) : (listData?.data || []).length === 0 ? (
                      <EmptyState message={hasFilters ? 'No units match the current filters' : 'No units yet'} />
                    ) : (
                      (listData?.data || []).map((unit) => (
                        <UnitListRow
                          key={unit.id}
                          unit={unit}
                          selectionEnabled={hasEligibleStatus}
                          selected={selectedIds.includes(unit.id)}
                          onToggleSelect={() => toggleSelected(unit.id)}
                          onClick={() => dispatch(selectUnit(unit.id))}
                          onDelete={async () => {
                            if (!(await confirmDialog(`Delete unit ${unit.unitNumber}?`, { danger: true, confirmText: 'Delete' }))) return;
                            try {
                              await deleteUnit({ propertyId: propertyId!, unitId: unit.id }).unwrap();
                              toast.success('Deleted');
                            } catch (e: any) {
                              toast.error(e?.data?.errors?.[0]?.message || 'Cannot delete');
                            }
                          }}
                        />
                      ))
                    )}
                  </div>
                </TableScrollWrapper>

                {/* Pagination Toolbar (Tenants List format) */}
                {meta && meta.total >= 10 && (
                  <div className="ut-pagination tenant-pagination billing-pagination">
                    <div className="pagination-left">
                      <div className="page-size-selector">
                        <label htmlFor="unit-page-size">Rows per page:</label>
                        <select
                          id="unit-page-size"
                          value={pageSize}
                          onChange={(e) => {
                            setPageSize(Number(e.target.value));
                            setPage(1);
                          }}
                        >
                          <option value={10}>10</option>
                          <option value={25}>25</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                        </select>
                      </div>
                    </div>

                    <div className="page-btns">
                      <button
                        disabled={page === 1}
                        onClick={() => setPage((p) => p - 1)}
                        title="Previous page"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span className="page-num-display">
                        Page {page} of {meta.totalPages}
                      </span>
                      <button
                        disabled={page >= meta.totalPages}
                        onClick={() => setPage((p) => p + 1)}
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

          {/* ── Grid View ── */}
          {viewMode === 'grid' && (
            <div className="unit-grid-view">
              {listLoading
                ? <div className="units-loading"><Building2 size={24} /><span>Loading…</span></div>
                : (listData?.data || []).length === 0
                  ? <EmptyState message={hasFilters ? 'No units match the current filters' : 'No units yet'} />
                  : (listData?.data || []).map((unit) => (
                      <UnitGridCard key={unit.id} unit={unit} onClick={() => dispatch(selectUnit(unit.id))} />
                    ))
              }
            </div>
          )}

          {/* ── Pagination (grid view) ── */}
          {viewMode === 'grid' && meta && meta.totalPages > 1 && (
            <div className="ut-pagination tenant-pagination billing-pagination">
              <div className="pagination-left">
                <span className="page-num-display">
                  Showing {(meta.page - 1) * meta.limit + 1}–{Math.min(meta.page * meta.limit, meta.total)} of {meta.total}
                </span>
              </div>
              <div className="page-btns">
                <button disabled={page === 1} onClick={() => setPage((p) => p - 1)} title="Previous page">
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">Page {page} of {meta.totalPages}</span>
                <button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} title="Next page">
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Floor plan hover tooltip — portaled so it's never clipped by the
          scrollable floor grid or the cell's own hover transform. */}
      {hoveredUnit && createPortal(
        <UnitTooltipPortal unit={hoveredUnit.unit} anchorRect={hoveredUnit.rect} />,
        document.body
      )}

      {/* Drawers / Modals */}
      {drawerOpen && selectedUnitId && selectedUnitId !== 'new' && (
        <UnitDetailDrawer propertyId={propertyId!} unitId={selectedUnitId} />
      )}
      {drawerOpen && selectedUnitId === 'new' && (
        <CreateUnitModal
          key={newUnitFloor ?? 'new'}
          propertyId={propertyId!}
          towers={towers}
          selectedTowerId={selectedTowerId || ''}
          defaultFloorNumber={newUnitFloor ?? undefined}
          onClose={() => setNewUnitFloor(null)}
        />
      )}
      {bulkCreateOpen && (
        <BulkCreateModal propertyId={propertyId!} towers={towers} />
      )}
      {towerModal !== null && (
        <TowerFormModal
          propertyId={propertyId!}
          tower={towerModal === 'new' ? null : towerModal}
          onClose={() => setTowerModal(null)}
        />
      )}
    </div>
  );
}

/* ── Floor plan unit tooltip (portal) ──────────
   Rendered into document.body and positioned against the real viewport, so it
   flips above/below and clamps horizontally to wherever it actually fits —
   instead of a fixed CSS direction that breaks near any edge. */
function UnitTooltipPortal({ unit, anchorRect }: { unit: FloorPlanUnit; anchorRect: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; arrowLeft: number; placement: 'top' | 'bottom' } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const margin = 10;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tw = el.offsetWidth;
    const th = el.offsetHeight;

    const spaceAbove = anchorRect.top - margin;
    const spaceBelow = vh - anchorRect.bottom - margin;
    const placement: 'top' | 'bottom' = spaceAbove >= th + gap || spaceAbove >= spaceBelow ? 'top' : 'bottom';
    const top = placement === 'top'
      ? Math.max(margin, anchorRect.top - th - gap)
      : Math.min(vh - th - margin, anchorRect.bottom + gap);

    const center = anchorRect.left + anchorRect.width / 2;
    const left = Math.min(Math.max(center - tw / 2, margin), vw - tw - margin);
    const arrowLeft = Math.min(Math.max(center - left, 12), tw - 12);

    setPos({ top, left, arrowLeft, placement });
  }, [anchorRect]);

  return (
    <div
      ref={ref}
      className="unit-tooltip-portal"
      style={pos ? { top: pos.top, left: pos.left, opacity: 1 } : { top: anchorRect.top, left: anchorRect.left, opacity: 0 }}
    >
      <div className="ut-tip-header">
        <span className="ut-tip-num">{unit.unitNumber}</span>
        <span className="ut-tip-status" style={{ background: STATUS_COLOR[unit.status] + '33', color: STATUS_COLOR[unit.status] }}>
          {unit.status.replace(/_/g, ' ')}
        </span>
      </div>
      <div className="ut-tip-rows">
        <span>Type</span><span>{unit.unitType.replace(/_/g, ' ')}</span>
        {unit.areaSqft && <><span>Area</span><span>{unit.areaSqft} sqft</span></>}
        <span>Furnishing</span><span>{unit.furnishing.replace(/_/g, ' ')}</span>
        {unit.tower && <><span>Tower</span><span>{unit.tower.name}</span></>}
      </div>
      {pos && <div className={`ut-tip-arrow ut-tip-arrow-${pos.placement}`} style={{ left: pos.arrowLeft }} />}
    </div>
  );
}

/* ── Empty State ──────────────────────────── */
function EmptyState({ message }: { message: string }) {
  return (
    <div className="units-empty">
      <Building2 size={40} />
      <p>{message}</p>
    </div>
  );
}

/* Bulk status change is limited to Available / Reserved — the other statuses
   (Maintenance, Not for Rent) require a per-unit reason and are handled individually. */
const BULK_STATUS_OPTIONS = STATUSES.filter((s) => s.key === 'available' || s.key === 'reserved');

/* ── Bulk status action bar (List view) ────────── */
function BulkStatusBar({ count, total, isLoading, mayClearShop, onApply, onClear }: {
  count: number;
  total: number;
  isLoading: boolean;
  /** Selection may include Reserved units, which lose their shop name/images when made Available. */
  mayClearShop: boolean;
  onApply: (status: string) => void;
  onClear: () => void;
}) {
  const [status, setStatus] = useState<string>(BULK_STATUS_OPTIONS[0].key);

  const warn = mayClearShop && status === 'available';

  const apply = () => {
    if (warn && !window.confirm(
      'Reserved units moved to Available will have their shop name, logo and shopfront image permanently deleted. This cannot be undone.\n\nContinue?',
    )) return;
    onApply(status);
  };

  return (
    <div className="ut-bulk-bar" onClick={(e) => e.stopPropagation()}>
      <span className="ut-bulk-count">
        {count} selected{count === total && total > 0 ? ' (all)' : ''}
      </span>
      <select value={status} onChange={(e) => setStatus(e.target.value)}>
        {BULK_STATUS_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
      </select>
      <button className="ut-bulk-apply" disabled={isLoading} onClick={apply}>
        {isLoading ? 'Applying…' : 'Apply'}
      </button>
      <button className="ut-bulk-clear" onClick={onClear}>Clear selection</button>
      {warn && (
        <span style={{ color: 'var(--danger, #b91c1c)', fontSize: '0.75rem' }}>
          Shop name &amp; images of Reserved units will be deleted.
        </span>
      )}
    </div>
  );
}

/* ── P-Unit List Row ─────────────────────────── */
function UnitListRow({ unit, selectionEnabled, selected, onToggleSelect, onClick, onDelete }: {
  unit: UnitListItem; selectionEnabled: boolean; selected: boolean; onToggleSelect: () => void; onClick: () => void; onDelete: () => void;
}) {
  /* Bulk status change only targets Available/Reserved, and only once the user has
     explicitly filtered to one of those statuses — so no checkbox otherwise. */
  const selectable = selectionEnabled && (unit.status === 'available' || unit.status === 'reserved');
  const statusColor = STATUS_COLOR[unit.status] || '#6b7280';

  return (
    <div className={`ul-row${selectionEnabled ? ' with-select' : ''}${selected ? ' selected' : ''}`} onClick={onClick}>
      {selectionEnabled && (
        selectable ? (
          <input
            type="checkbox"
            className="ul-checkbox"
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={onToggleSelect}
          />
        ) : (
          <span className="ul-checkbox-spacer" />
        )
      )}
      <div className="ul-unitno">
        <span className="ul-dot" style={{ background: statusColor }} />
        <span>{unit.unitNumber}</span>
        {unit.tower && <span className="ul-tower-tag">{unit.tower.name}</span>}
      </div>
      <div>
        <span className="ul-type-badge">{unit.unitType.replace(/_/g, ' ')}</span>
      </div>
      <div className="ul-cell-muted">{unit.floorLabel ?? (unit.floorNumber != null ? `${unit.floorNumber}F` : '—')}</div>
      <div className="ul-cell-muted">{unit.areaSqft ? `${unit.areaSqft} ft²` : '—'}</div>
      <div>
        <span
          className="ul-status-badge"
          style={{
            color: statusColor,
            background: statusColor + '18',
            borderColor: statusColor + '40',
          }}
        >
          <span className="ul-sdot" style={{ background: statusColor }} />
          {unit.status.replace(/_/g, ' ')}
        </span>
      </div>
      <div className="capitalize ul-furn">{unit.furnishing.replace(/_/g, ' ')}</div>
      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <PermissionGuard permission="unit.delete">
          <button
            className="ul-del"
            onClick={onDelete}
            title="Delete unit"
          >
            <Trash2 size={13} />
          </button>
        </PermissionGuard>
      </div>
    </div>
  );
}

/* ── P-Unit Grid Card ───────────────────────── */
function UnitGridCard({ unit, onClick }: { unit: UnitListItem; onClick: () => void }) {
  const color = STATUS_COLOR[unit.status];
  return (
    <div className="ug-card" onClick={onClick}>
      <div className="ug-top-bar" style={{ background: color }} />
      <div className="ug-card-inner">
        <div className="ug-card-head">
          <span className="ug-num">{unit.unitNumber}</span>
          <span className="ug-status-label" style={{ color, background: color + '18' }}>
            {unit.status.replace(/_/g, ' ')}
          </span>
        </div>
        <div className="ug-type">{unit.unitType.replace(/_/g, ' ')}</div>
        <div className="ug-meta">
          {unit.floorNumber != null && (
            <span>
              <ChevronRight size={10} />
              {unit.floorLabel ?? `${unit.floorNumber}F`}
            </span>
          )}
          {unit.areaSqft && <span>{unit.areaSqft} ft²</span>}
        </div>
        {unit.meters.length > 0 && (
          <div className="ug-meters">
            {unit.meters.map((m) => (
              <span key={m.meterType} className="meter-chip" title={m.meterType}>
                {m.meterType === 'electricity' ? <Zap size={10} />
                  : m.meterType === 'water' ? <Droplets size={10} />
                  : <Wind size={10} />}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Create P-Unit Modal ────────────────────── */
function CreateUnitModal({
  propertyId, towers, selectedTowerId, defaultFloorNumber, onClose,
}: {
  propertyId: string;
  towers: Tower[];
  selectedTowerId: string;
  defaultFloorNumber?: number;
  onClose?: () => void;
}) {
  const dispatch = useAppDispatch();
  const close = () => { dispatch(selectUnit(null as any)); onClose?.(); };

  // Queries are already warm (same args used in the main tab), so the cached
  // data is available synchronously for the initial state calculation below.
  const { data: typesData } = useGetUnitTypesQuery();
  const { data: floorsData } = useGetFloorSetupsQuery({ propertyId });
  const { data: propertyData } = useGetPropertyQuery(propertyId);
  const { data: currencyRatesData } = useGetCurrencyRatesQuery({ propertyId });
  const { data: rentalRatesData } = useGetRentalRateSetupsQuery({ propertyId });
  const rentalRates = rentalRatesData?.data || [];

  const floors = floorsData?.data || [];

  // Resolve the label for the default floor immediately (cache is already warm)
  const defaultFloorSetup = defaultFloorNumber != null
    ? floors.find((f) => f.floorNumber === defaultFloorNumber)
    : undefined;
  const defaultFloorLabel = defaultFloorSetup?.floorLabel ?? '';

  const [form, setForm] = useState({
    unitNumber: '', unitType: '', zone: '', shopName: '', towerId: selectedTowerId, sectionId: '',
    floorNumber: defaultFloorNumber != null ? String(defaultFloorNumber) : '',
    floorLabel: defaultFloorLabel,
    unitLevel: '',
    areaSqft: '', areaSqm: '',
    direction: '', furnishing: 'unfurnished', ownershipType: 'company',
    rentalPeriod: '', rentalPeriodUnit: 'month', calculationOn: 'fixed', rate: '', currency: '',
    description: '',
    commonBillCalculate: false,
    useFloorLabelPrefix: true,
  });

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const setAreaSqft = (v: string) => setForm((f) => ({
    ...f, areaSqft: v, areaSqm: v ? (Number(v) / SQM_TO_SQFT).toFixed(2) : '',
  }));
  const setAreaSqm = (v: string) => setForm((f) => ({
    ...f, areaSqm: v, areaSqft: v ? (Number(v) * SQM_TO_SQFT).toFixed(2) : '',
  }));
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [createUnit, { isLoading }] = useCreateUnitMutation();
  const unitTypes = typesData?.data || [];

  const matchedRentalRate = useMemo(() => {
    if (!form.floorNumber || !form.unitType) return null;
    const fn = Number(form.floorNumber);
    const lvl = form.unitLevel.trim() || null;
    return rentalRates.find(
      (r) => r.floorNumber === fn && r.unitType === form.unitType && (r.unitLevel || null) === lvl,
    ) || null;
  }, [rentalRates, form.floorNumber, form.unitType, form.unitLevel]);

  // Auto-fill Calculation & Rate from matching Rental Rate Setup (user can still override)
  useEffect(() => {
    if (!matchedRentalRate) return;
    setForm((f) => ({
      ...f,
      calculationOn: matchedRentalRate.cMethod === 'per_sqft' ? 'per_sqft' : 'fixed',
      rate: String(Number(matchedRentalRate.rate)),
    }));
  }, [matchedRentalRate]);
  const currencyOptions = currencyRatesData?.data || [];

  const totalFloors = propertyData?.data?.totalFloors ?? 0;
  // All floor numbers 1..totalFloors — shown regardless of whether floor setup exists
  const allFloorNumbers = totalFloors > 0
    ? Array.from({ length: totalFloors }, (_, i) => i + 1)
    : [];
  const selectedTower = towers.find((t) => t.id === form.towerId);
  const sections = selectedTower?.sections || [];
  const selectedFloor = floors.find((f) => f.floorNumber === Number(form.floorNumber));
  // True when user has chosen a floor number that hasn't been configured in Floor Setup
  const floorHasNoSetup = !!form.floorNumber && !selectedFloor;

  /* Prefix from Floor Setup's prefix field (not the floor label) */
  const floorPrefix = selectedFloor?.prefix ?? '';
  const unitNumberPrefix = form.useFloorLabelPrefix && floorPrefix ? `${floorPrefix}` : '';
  const fullUnitNumber = `${unitNumberPrefix}${form.unitNumber.trim()}`;

  const isUnitNumberMissing = hasAttemptedSubmit && !form.unitNumber.trim();
  const isUnitTypeMissing = hasAttemptedSubmit && !form.unitType;
  const isFloorLabelMissing = hasAttemptedSubmit && !form.floorLabel.trim();
  const isCurrencyMissing = hasAttemptedSubmit && !form.currency;
  const isAreaMissing = hasAttemptedSubmit && (!form.areaSqft || Number(form.areaSqft) <= 0);

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    const missing: string[] = [];
    if (!form.unitNumber.trim()) missing.push('P-Unit Number');
    if (!form.unitType) missing.push('P-Unit Type');
    if (!form.floorLabel.trim()) missing.push('Floor Label');
    if (!form.currency) missing.push('Currency');
    if (!form.areaSqft || Number(form.areaSqft) <= 0) missing.push('Area');

    if (missing.length > 0) {
      toast.error('Please fill in all required fields');
      return;
    }
    try {
      await createUnit({
        propertyId,
        data: {
          unitNumber:    fullUnitNumber,
          unitType:      form.unitType,
          zone:          form.zone            || undefined,
          shopName:      form.shopName.trim() || undefined,
          towerId:       form.towerId         || undefined,
          sectionId:     form.sectionId       || undefined,
          floorNumber:   form.floorNumber ? Number(form.floorNumber) : undefined,
          floorLabel:    form.floorLabel  || undefined,
          unitLevel:     form.unitLevel   || null,
          areaSqft:      form.areaSqft    ? Number(form.areaSqft)    : undefined,
          areaSqm:       form.areaSqm     ? Number(form.areaSqm)     : undefined,
          direction:     form.direction   || undefined,
          furnishing:    form.furnishing,
          ownershipType: form.ownershipType,
          rentalPeriod:     form.rentalPeriod ? Number(form.rentalPeriod) : undefined,
          rentalPeriodUnit: form.rentalPeriodUnit,
          calculationOn:    form.calculationOn,
          rate:          form.rate ? Number(form.rate) : undefined,
          currency:      form.currency,
          description:   form.description || undefined,
          commonBillCalculate: form.commonBillCalculate,
        } as any,
      }).unwrap();
      if (form.shopName.trim()) {
        dispatch(mallApi.util.invalidateTags(['Shops']));
      }
      toast.success(`P-Unit ${fullUnitNumber} created`);
      close();
    } catch (e: any) {
      const err = e?.data?.errors?.[0];
      if (err?.code === 'UNIT_NUMBER_TAKEN') {
        toast.error(`P-Unit number "${fullUnitNumber}" already exists`);
      } else {
        toast.error(err?.message || 'Failed to create unit');
      }
    }
  };

  return (
    <div className="cu-overlay">
      <div className="cu-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cu-header">
          <div>
            <h3>Add New Property Unit</h3>
            <p className="cu-subtitle">Fill in the details for the new unit</p>
          </div>
          <button className="cu-close" onClick={close}><X size={18} /></button>
        </div>

        <div className="cu-body">

          {/* Row 1: Section only (tower is auto-set from context), or full picker if browsing all */}
          {towers.length > 0 && (
            selectedTowerId ? (
              /* Tower already set from context — only show Section if the tower has sections */
              sections.length > 0 && (
                <div className="cu-grid">
                  <div className="cu-field">
                    <label>Section</label>
                    <select value={form.sectionId} onChange={(e) => set('sectionId', e.target.value)}>
                      <option value="">No section</option>
                      {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                </div>
              )
            ) : (
              /* Viewing all units — let user pick tower + section manually */
              <div className="cu-grid">
                <div className="cu-field">
                  <label>Tower <span className="cu-opt">(optional)</span></label>
                  <select value={form.towerId} onChange={(e) => { set('towerId', e.target.value); set('sectionId', ''); }}>
                    <option value="">No tower</option>
                    {towers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                {sections.length > 0 && (
                  <div className="cu-field">
                    <label>Section</label>
                    <select value={form.sectionId} onChange={(e) => set('sectionId', e.target.value)}>
                      <option value="">No section</option>
                      {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                )}
              </div>
            )
          )}

          {/* Row 2: Floor Number + Floor Label */}
          <div className="cu-grid">
            <div className="cu-field">
              <label>Floor Number</label>
              <select value={form.floorNumber} onChange={(e) => {
                const floorNum = e.target.value;
                set('floorNumber', floorNum);
                const floor = floors.find((f) => f.floorNumber === Number(floorNum));
                if (floor) {
                  set('floorLabel', floor.floorLabel);
                } else {
                  set('floorLabel', '');
                }
              }}>
                <option value="">Select floor number…</option>
                {allFloorNumbers.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              {floorHasNoSetup && (
                <span style={{ color: 'var(--warning)', fontSize: '0.78rem', marginTop: 4, display: 'block' }}>
                  Floor label hasn't been configured
                </span>
              )}
            </div>
            <div className="cu-field">
              <label>Floor Label *</label>
              <input
                value={form.floorLabel}
                onChange={(e) => set('floorLabel', e.target.value)}
                readOnly
                className={isFloorLabelMissing ? 'cu-input-error' : ''}
                title={selectedFloor ? 'Floor label is automatically set from floor setup' : ''}
              />
              {isFloorLabelMissing && <span className="cu-error-text">Floor label is required</span>}
            </div>
          </div>

          {/* Row 3: P-Unit Number + Type */}
          <div className="cu-grid" style={{ alignItems: 'start' }}>
            <div className="cu-field">
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>P-Unit Number *</span>
                <span style={{ fontSize: '0.7rem', fontWeight: 400, color: fullUnitNumber.length >= 15 ? '#ef4444' : '#9ca3af', marginLeft: 'auto', paddingLeft: 8 }}>{fullUnitNumber.length}/15</span>
                {floorPrefix && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', marginLeft: 8 }}>
                    <input
                      type="checkbox"
                      style={{ width: 'auto', margin: 0, accentColor: 'var(--accent)', cursor: 'pointer' }}
                      checked={form.useFloorLabelPrefix}
                      onChange={(e) => {
                      const enabling = e.target.checked;
                      setForm((f) => {
                        const maxInput = enabling ? Math.max(0, 15 - floorPrefix.length) : 15;
                        return {
                          ...f,
                          useFloorLabelPrefix: enabling,
                          unitNumber: f.unitNumber.slice(0, maxInput),
                        };
                      });
                    }}
                    />
                    <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Prefix</span>
                  </label>
                )}
              </label>
              <div style={{ position: 'relative', width: '100%' }}>
                {unitNumberPrefix && (
                  <span style={{
                    position: 'absolute', left: 11, bottom: 9,
                    pointerEvents: 'none', userSelect: 'none',
                    color: 'var(--text-primary)', fontSize: '0.85rem', zIndex: 1,
                    lineHeight: 1,
                  }}>
                    {unitNumberPrefix}
                  </span>
                )}
                <input
                  placeholder={unitNumberPrefix ? '' : 'e.g. A-101'}
                  value={form.unitNumber}
                  onChange={(e) => set('unitNumber', e.target.value)}
                  maxLength={unitNumberPrefix ? Math.max(0, 15 - unitNumberPrefix.length) : 15}
                  className={isUnitNumberMissing ? 'cu-input-error' : ''}
                  style={unitNumberPrefix ? { paddingLeft: `calc(11px + ${unitNumberPrefix.length}ch + 2px)` } : {}}
                />
              </div>
              {isUnitNumberMissing && <span className="cu-error-text">P-Unit number is required</span>}
            </div>
            <div className="cu-field">
              <label>P-Unit Type *</label>
              <select
                value={form.unitType}
                onChange={(e) => set('unitType', e.target.value)}
                className={isUnitTypeMissing ? 'cu-input-error' : ''}
              >
                <option value="">Select type…</option>
                {unitTypes.length > 0
                  ? ['residential', 'commercial', 'storage', 'parking'].map((cat) => {
                      const items = unitTypes.filter((t) => t.category === cat);
                      if (items.length === 0) return null;
                      return (
                        <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)}>
                          {items.map((t) => <option key={t.id} value={t.code}>{t.name}</option>)}
                        </optgroup>
                      );
                    })
                  : ['studio','one_bedroom','two_bedroom','three_bedroom','penthouse','shop','office','warehouse'].map((t) =>
                      <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
              </select>
              {isUnitTypeMissing && <span className="cu-error-text">P-Unit type is required</span>}
            </div>
          </div>

          {/* Row 4: Unit-Level + Currency + Category */}
          <div className="cu-grid">
            <div className="cu-field">
              <label>Unit-Level</label>
              <select value={form.unitLevel} onChange={(e) => set('unitLevel', e.target.value)}>
                <option value="">-</option>
                {UNIT_LEVEL_OPTIONS.map((lvl) => <option key={lvl} value={lvl}>{lvl}</option>)}
              </select>
            </div>
            <div className="cu-field">
              <label>Currency *</label>
              <select
                value={form.currency}
                onChange={(e) => set('currency', e.target.value)}
                className={isCurrencyMissing ? 'cu-input-error' : ''}
              >
                <option value="">Select currency…</option>
                {[...currencyOptions].sort((a: any, b: any) => (b.isBaseCurrency ? 1 : 0) - (a.isBaseCurrency ? 1 : 0)).map((c: any) => (
                  <option key={c.id || c.currency} value={c.currency}>
                    {c.currency}{c.isBaseCurrency ? ' (Base)' : ''}
                  </option>
                ))}
              </select>
              {isCurrencyMissing && <span className="cu-error-text">Currency is required</span>}
            </div>
          </div>
          <div className="cu-grid">
            <div className="cu-field">
              <label>Category <span className="cu-opt">(optional)</span></label>
              <select value={form.zone} onChange={(e) => set('zone', e.target.value)}>
                <option value="">-</option>
                {ZONE_OPTIONS.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
            <div className="cu-field">
              <label>Shop Name <span className="cu-opt">(optional)</span></label>
              <input
                placeholder="e.g. Nike, Starbucks"
                value={form.shopName}
                onChange={(e) => set('shopName', e.target.value)}
              />
            </div>
          </div>


          {/* Row 5: Area (sqft) + Area (sqm) */}
          <div className="cu-grid">
            <div className="cu-field">
              <label>Area (sqft) *</label>
              <input
                type="number"
                min={0}
                placeholder="e.g. 850"
                value={form.areaSqft}
                onChange={(e) => setAreaSqft(e.target.value)}
                className={isAreaMissing ? 'cu-input-error' : ''}
              />
              {isAreaMissing && <span className="cu-error-text">Area is required</span>}
            </div>
            <div className="cu-field">
              <label>Area (sqm) *</label>
              <input
                type="number"
                min={0}
                placeholder="e.g. 79"
                value={form.areaSqm}
                onChange={(e) => setAreaSqm(e.target.value)}
                className={isAreaMissing ? 'cu-input-error' : ''}
              />
              {isAreaMissing && <span className="cu-error-text">Area is required</span>}
            </div>
          </div>

          {/* Row 6: Rental Period + Unit + Calculation + Rate */}
          <div className="cu-grid cu-grid-4">
            <div className="cu-field">
              <label>Rental Period</label>
              <input type="number" min={0} placeholder="e.g. 12" value={form.rentalPeriod} onChange={(e) => set('rentalPeriod', e.target.value)} />
            </div>
            <div className="cu-field">
              <label>Period Unit</label>
              <select value={form.rentalPeriodUnit} onChange={(e) => set('rentalPeriodUnit', e.target.value)}>
                <option value="day">Day</option>
                <option value="month">Month</option>
                <option value="year">Year</option>
              </select>
            </div>
            <div className="cu-field">
              <label>Calculation</label>
              <select value={form.calculationOn} onChange={(e) => set('calculationOn', e.target.value)}>
                <option value="fixed">Fixed</option>
                <option value="per_sqft">Per SqFt</option>
              </select>
            </div>
            <div className="cu-field">
              <label>Rate</label>
              <input type="number" min={0} placeholder="e.g. 3500" value={form.rate} onChange={(e) => set('rate', e.target.value)} />
            </div>
          </div>
          {matchedRentalRate && (
            <div style={{ fontSize: '0.76rem', color: 'var(--accent, #10b981)', marginTop: -6 }}>
              Auto-filled from Rental Rate Setup <strong>{matchedRentalRate.rateCode}</strong> (you can override manually)
            </div>
          )}

          {/* Row 7: Furnishing + Ownership */}
          <div className="cu-grid">
            <div className="cu-field">
              <label>Furnishing</label>
              <select value={form.furnishing} onChange={(e) => set('furnishing', e.target.value)}>
                <option value="unfurnished">Unfurnished</option>
                <option value="semi_furnished">Semi-Furnished</option>
                <option value="fully_furnished">Fully Furnished</option>
              </select>
            </div>
            <div className="cu-field">
              <label>Ownership</label>
              <select value={form.ownershipType} onChange={(e) => set('ownershipType', e.target.value)}>
                <option value="company">Company</option>
                <option value="individual">Individual</option>
                <option value="strata">Strata Title</option>
              </select>
            </div>
          </div>

          {/* Row 8: Notes */}
          <div className="cu-field">
            <label>Notes <span className="cu-opt">(optional)</span></label>
            <textarea rows={2} placeholder="Any notes about this unit…" value={form.description} onChange={(e) => set('description', e.target.value)} />
          </div>

          {/* Row 9: Common Bill */}
          <div className="cu-field">
            <label
              style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', userSelect: 'none' }}
            >
              <input
                type="checkbox"
                checked={form.commonBillCalculate}
                onChange={(e) => setForm((f) => ({ ...f, commonBillCalculate: e.target.checked }))}
                style={{ width: '16px', height: '16px', accentColor: '#10b981', cursor: 'pointer' }}
              />
              <span>Common Bill Calculate</span>
              <span className="cu-opt" style={{ fontSize: '12px' }}>Include this unit in common area bill calculation</span>
            </label>
          </div>
        </div>

        <div className="cu-footer">
          <button className="cu-btn-cancel" onClick={close}>Cancel</button>
          <button
            className="cu-btn-submit"
            onClick={handleSubmit}
            disabled={isLoading}
          >
            {isLoading ? 'Creating…' : '+ Add P-Unit'}
          </button>
        </div>
      </div>
    </div>
  );
}
