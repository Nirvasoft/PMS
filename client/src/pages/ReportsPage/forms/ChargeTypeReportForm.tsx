import { useState, useMemo, useEffect } from 'react';
import toast from 'react-hot-toast';
import { FileText, RotateCcw } from 'lucide-react';
import { ReportNoticeModal, type ReportNoticeState } from '../components/ReportNoticeModal';
import {
  useGetChargeCategoriesQuery,
  useGetChargeTypesQuery,
  useLazyGetChargeTypesReportQuery,
} from '../../../store/api/billingApi';
import { useGetFloorSetupsQuery, useGetPropertiesQuery } from '../../../store/api/propertiesApi';
import ComboBox from '../../../components/ComboBox';
import { openChargeTypeReportPreview } from '../utils/chargeTypePrintPreview';

export default function ChargeTypeReportForm({ activeProperty }: { activeProperty: string }) {
  const [triggerFetchReport, { isFetching: generatingReport }] =
    useLazyGetChargeTypesReportQuery();

  const { data: floorsData } = useGetFloorSetupsQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const { data: categoriesData } = useGetChargeCategoriesQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });

  const floorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of floorsData?.data ?? []) {
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, f.floorLabel?.trim() || `Floor ${f.floorNumber}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floorNumber, floorLabel]) => ({ floorNumber, floorLabel }));
  }, [floorsData]);

  const categories = categoriesData?.data ?? [];
  const chargeTypes = chargeTypesData?.data ?? [];

  const [floorFilter, setFloorFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [chargeTypeFilter, setChargeTypeFilter] = useState<string>('');
  const [taxFilter, setTaxFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('active');
  const [sortBy, setSortBy] = useState<string>('floor');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [notice, setNotice] = useState<ReportNoticeState | null>(null);

  useEffect(() => {
    setFloorFilter('');
    setChargeTypeFilter('');
  }, [activeProperty]);

  const filteredChargeTypeOptions = useMemo(() => {
    return chargeTypes
      .filter((ct) => (!categoryFilter || ct.category === categoryFilter))
      .map((ct) => ({
        id: ct.id,
        label: ct.name,
        sublabel: `${ct.code} · ${ct.category}`,
      }));
  }, [chargeTypes, categoryFilter]);

  const handleResetFilters = () => {
    setFloorFilter('');
    setCategoryFilter('');
    setChargeTypeFilter('');
    setTaxFilter('');
    setStatusFilter('active');
    setSortBy('floor');
    setSortOrder('asc');
  };

  const handleGenerateReport = async () => {
    try {
      const floorNumber = floorFilter !== '' ? Number(floorFilter) : undefined;
      const resp = await triggerFetchReport({
        propertyId: activeProperty || undefined,
        floorNumber,
        category: categoryFilter || undefined,
        chargeTypeId: chargeTypeFilter || undefined,
        taxStatus: taxFilter || undefined,
        status: statusFilter || 'active',
      }).unwrap();

      const rawRows = resp?.data ?? [];
      if (rawRows.length === 0) {
        setNotice({
          variant: 'empty',
          title: 'No Charge Types Found',
          message:
            'No charge types matched the selected filters. Try adjusting or resetting your filters.',
        });
        return;
      }

      const dir = sortOrder === 'desc' ? -1 : 1;
      const sortedRows = [...rawRows].sort((a, b) => {
        const fa = a.floorNumber ?? Number.MAX_SAFE_INTEGER;
        const fb = b.floorNumber ?? Number.MAX_SAFE_INTEGER;
        if (sortBy === 'floor') {
          if (fa !== fb) return (fa - fb) * dir;
          return a.name.localeCompare(b.name);
        }
        // Keep floor grouping intact while sorting items within each floor
        if (fa !== fb) return fa - fb;
        if (sortBy === 'code') {
          return a.code.localeCompare(b.code, undefined, { numeric: true }) * dir;
        }
        if (sortBy === 'name') {
          return a.name.localeCompare(b.name) * dir;
        }
        if (sortBy === 'category') {
          return a.category.localeCompare(b.category) * dir;
        }
        if (sortBy === 'totalCount') {
          return (a.totalCount - b.totalCount) * dir;
        }
        return 0;
      });

      const activePropName = activeProperty
        ? (propertiesData?.data || []).find((p) => p.id === activeProperty)?.name
        : 'All Properties';

      const selectedFloorLabel =
        floorFilter !== ''
          ? floorOptions.find((f) => String(f.floorNumber) === floorFilter)?.floorLabel ||
            `Floor ${floorFilter}`
          : undefined;

      const selectedCategoryLabel = categoryFilter
        ? categories.find((c) => c.code === categoryFilter)?.description || categoryFilter
        : undefined;

      const selectedChargeTypeLabel = chargeTypeFilter
        ? chargeTypes.find((ct) => ct.id === chargeTypeFilter)?.name
        : undefined;

      const opened = openChargeTypeReportPreview(sortedRows, {
        propertyName: activePropName,
        showPropertyColumn: !activeProperty,
        floorLabel: selectedFloorLabel,
        categoryLabel: selectedCategoryLabel,
        chargeTypeLabel: selectedChargeTypeLabel,
        taxStatus: taxFilter || undefined,
        status: statusFilter,
        sortBy,
        sortOrder,
      });

      if (!opened) {
        toast.error('Pop-up blocked. Please allow pop-ups to preview the report.');
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      setNotice({
        variant: 'error',
        title: 'Failed to Generate Report',
        message:
          _errObj.data?.errors?.[0]?.message ||
          _errObj.data?.message ||
          'An unexpected error occurred while loading the Charge Type report.',
      });
    }
  };

  return (
    <div className="rp-clean-card">
      <div className="rp-grid-3">
        {/* Row 1: Floor Level, Charge Category, Charge Type */}
        <div className="rb-field">
          <label>Floor Level</label>
          <select
            value={floorFilter}
            onChange={(e) => setFloorFilter(e.target.value)}
          >
            <option value="">All Floors</option>
            {floorOptions.map((f) => (
              <option key={f.floorNumber} value={String(f.floorNumber)}>
                {f.floorLabel}
              </option>
            ))}
          </select>
        </div>

        <div className="rb-field">
          <label>Charge Category</label>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setChargeTypeFilter('');
            }}
          >
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.code}>
                {cat.description || cat.code}
              </option>
            ))}
          </select>
        </div>

        <div className="rb-field">
          <label>Charge Type</label>
          <ComboBox
            value={chargeTypeFilter}
            onChange={setChargeTypeFilter}
            options={filteredChargeTypeOptions}
            placeholder="All Charge Types"
          />
        </div>

        {/* Row 2: Tax Status, Status, Sort By & Order */}
        <div className="rb-field">
          <label>Tax Status</label>
          <select
            value={taxFilter}
            onChange={(e) => setTaxFilter(e.target.value)}
          >
            <option value="">All</option>
            <option value="taxable">Taxable</option>
            <option value="non_taxable">Non-Taxable</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </select>
        </div>

        <div className="rp-sort-pair">
          <div className="rb-field">
            <label>Sort By</label>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="floor">Floor Level</option>
              <option value="code">Charge Code</option>
              <option value="name">Charge Type Name</option>
              <option value="category">Category</option>
              <option value="totalCount">Total Count</option>
            </select>
          </div>
          <div className="rb-field">
            <label>Order</label>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
            >
              <option value="asc">Asc</option>
              <option value="desc">Desc</option>
            </select>
          </div>
        </div>
      </div>

      {/* Footer Bar */}
      <div className="rp-card-footer">
        <span className="rb-hint" style={{ margin: 0 }}>
          <FileText size={13} />
          Opens a printable report preview window (Print / Save as PDF).
        </span>
        <div className="rp-footer-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleResetFilters}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RotateCcw size={14} /> Reset
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerateReport}
            disabled={generatingReport}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileText size={14} /> {generatingReport ? 'Loading…' : 'Preview'}
          </button>
        </div>
      </div>

      <ReportNoticeModal
        notice={notice}
        onClose={() => setNotice(null)}
        onReset={handleResetFilters}
      />
    </div>
  );
}

