import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Tag, RotateCcw, X } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetSequencesQuery,
  useBulkSaveSequencesMutation,
  useDeleteSequenceMutation,
  type Prefix2Format,
} from '../../../store/api/sequenceApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { useConfirm } from '../../../components/DialogProvider';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { TableScrollWrapper } from '../BillingPage/components/TableScrollWrapper';
import '../BillingPage/BillingPage.css';
import './PrefixSetupPage.css';

// ── Module & Document Definitions ───────────────────────────

interface DocTypeDef {
  typeKey: string;
  label: string;
  module: string;
  defaultPrefix1: string;
  defaultPrefix2: Prefix2Format;
  defaultPad: number;
  defaultMode?: 'auto' | 'manual';
}

const MODULE_OPTIONS = [
  { id: 'organization', label: 'Organization' },
  { id: 'leasing', label: 'Leasing' },
  { id: 'crm', label: 'CRM' },
  { id: 'billing', label: 'Billing' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'parking', label: 'Parking' },
  { id: 'security', label: 'Security' },
];

const MODULE_LABELS: Record<string, string> = MODULE_OPTIONS.reduce((acc, m) => {
  acc[m.id] = m.label;
  return acc;
}, {} as Record<string, string>);

const DATE_PREFIX_LABELS: Record<Prefix2Format, string> = {
  none: '—',
  yymm: 'YYMM',
  mmyy: 'MMYY',
};

const PMS_DOCUMENT_TYPES: DocTypeDef[] = [
  // Organization
  { typeKey: 'tenant', label: 'Tenant Code', module: 'organization', defaultPrefix1: 'TNT', defaultPrefix2: 'none', defaultPad: 6, defaultMode: 'manual' },

  // Leasing
  { typeKey: 'lease', label: 'Lease Agreement', module: 'leasing', defaultPrefix1: 'LSE', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'quotation', label: 'Lease Quotation', module: 'leasing', defaultPrefix1: 'QUO', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'booking', label: 'Unit Booking', module: 'leasing', defaultPrefix1: 'BKG', defaultPrefix2: 'none', defaultPad: 6 },

  // CRM
  { typeKey: 'lead', label: 'CRM Lead', module: 'crm', defaultPrefix1: 'LD', defaultPrefix2: 'none', defaultPad: 6 },

  // Billing
  { typeKey: 'invoice', label: 'Sales Invoice', module: 'billing', defaultPrefix1: 'INV', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'receipt', label: 'Official Receipt', module: 'billing', defaultPrefix1: 'RCT', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'credit_note', label: 'Credit Note', module: 'billing', defaultPrefix1: 'CN', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'debit_note', label: 'Debit Note', module: 'billing', defaultPrefix1: 'DN', defaultPrefix2: 'none', defaultPad: 6 },

  // Maintenance
  { typeKey: 'ticket', label: 'Maintenance Ticket', module: 'maintenance', defaultPrefix1: 'TKT', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'work_order', label: 'Work Order', module: 'maintenance', defaultPrefix1: 'WO', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'inspection', label: 'Inspection Report', module: 'maintenance', defaultPrefix1: 'INS', defaultPrefix2: 'none', defaultPad: 6 },

  // Inventory
  { typeKey: 'purchase_requisition', label: 'Purchase Requisition', module: 'inventory', defaultPrefix1: 'PR', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'purchase_order', label: 'Purchase Order', module: 'inventory', defaultPrefix1: 'PO', defaultPrefix2: 'none', defaultPad: 6 },
  { typeKey: 'stock_movement', label: 'Stock Movement', module: 'inventory', defaultPrefix1: 'SM', defaultPrefix2: 'none', defaultPad: 6 },

  // Parking
  { typeKey: 'parking_pass', label: 'Parking Pass', module: 'parking', defaultPrefix1: 'PP', defaultPrefix2: 'none', defaultPad: 6 },

  // Security
  { typeKey: 'security_incident', label: 'Security Incident', module: 'security', defaultPrefix1: 'INC', defaultPrefix2: 'none', defaultPad: 6 },
];

const DOC_TYPE_LOOKUP = PMS_DOCUMENT_TYPES.reduce((acc, doc) => {
  acc[doc.typeKey] = doc;
  return acc;
}, {} as Record<string, DocTypeDef>);

// ── Helper: Format Sample Preview ───────────────────────────

function computeLiveSample(prefix1: string, prefix2: Prefix2Format, padLength: number, sampleVal: number = 1): string {
  const cleanPrefix = (prefix1 || '').trim().toUpperCase();
  const cleanPad = Math.max(3, Math.min(10, padLength || 6));
  const padded = String(sampleVal).padStart(cleanPad, '0');

  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');

  let datePart = '';
  if (prefix2 === 'yymm') {
    datePart = `${yy}${mm}`;
  } else if (prefix2 === 'mmyy') {
    datePart = `${mm}${yy}`;
  }

  return [cleanPrefix, datePart, padded].filter(Boolean).join('-');
}

// ── Row Model ───────────────────────────────────────────────

interface PrefixRow {
  rowId: string;
  typeKey: string;
  label: string;
  module: string;
  prefix1: string;
  prefix2: Prefix2Format;
  padLength: number;
  currentVal: number;
  mode?: 'auto' | 'manual';
}

function isRowModified(row: PrefixRow): boolean {
  const docDef = DOC_TYPE_LOOKUP[row.typeKey];
  if (!docDef) return false;

  const currentPrefix1 = (row.prefix1 || '').trim().toUpperCase();
  const defaultPrefix1 = (docDef.defaultPrefix1 || '').trim().toUpperCase();
  if (currentPrefix1 !== defaultPrefix1) return true;

  const currentPrefix2 = row.prefix2 || 'none';
  const defaultPrefix2 = docDef.defaultPrefix2 || 'none';
  if (currentPrefix2 !== defaultPrefix2) return true;

  const currentPad = Number(row.padLength) || 6;
  const defaultPad = Number(docDef.defaultPad) || 6;
  if (currentPad !== defaultPad) return true;

  if (row.typeKey === 'tenant') {
    const currentMode = row.mode || 'manual';
    const defaultMode = docDef.defaultMode || 'manual';
    if (currentMode !== defaultMode) return true;
  }

  return false;
}

type PrefixSortField = 'label' | 'module' | 'prefix1' | 'padLength';

export default function PrefixSetupPage() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();

  const activePropertyId = useSelectedPropertyId();
  const { data: propertiesScope } = useGetMyPropertyScopeQuery();
  const properties = propertiesScope?.data || [];
  const activeProperty = useMemo(
    () => properties.find((p) => p.id === activePropertyId) || null,
    [properties, activePropertyId],
  );

  // Module tab, search & sort
  const [activeTab, setActiveTab] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<PrefixSortField> | null>(null);

  const handleToggleSort = (field: PrefixSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  useEffect(() => {
    if (activeTab !== 'all' && sortState?.field === 'module') {
      setSortState(null);
    }
  }, [activeTab, sortState?.field]);

  // Fetch sequences from server for active property
  const { data: serverSequences = [], isLoading, refetch } = useGetSequencesQuery(
    activePropertyId ? { locationId: activePropertyId } : undefined,
    { skip: !activePropertyId, refetchOnMountOrArgChange: true },
  );

  const [bulkSaveSequences, { isLoading: isSaving }] = useBulkSaveSequencesMutation();
  const [deleteSequence] = useDeleteSequenceMutation();

  const [rows, setRows] = useState<PrefixRow[]>([]);

  useEffect(() => {
    if (serverSequences && serverSequences.length > 0) {
      const mapped: PrefixRow[] = serverSequences.map((s) => ({
        rowId: s.id || s.typeKey,
        typeKey: s.typeKey,
        label: s.label || DOC_TYPE_LOOKUP[s.typeKey]?.label || s.typeKey,
        module: DOC_TYPE_LOOKUP[s.typeKey]?.module || s.module || 'organization',
        prefix1: s.prefix1,
        prefix2: s.prefix2 || 'none',
        padLength: s.padLength || 6,
        currentVal: s.currentVal || 0,
        mode: s.mode || (s.typeKey === 'tenant' ? 'manual' : undefined),
      }));
      setRows(mapped);
    } else {
      const defaultRows: PrefixRow[] = PMS_DOCUMENT_TYPES.map((d) => ({
        rowId: d.typeKey,
        typeKey: d.typeKey,
        label: d.label,
        module: d.module,
        prefix1: d.defaultPrefix1,
        prefix2: d.defaultPrefix2,
        padLength: d.defaultPad,
        currentVal: 0,
        mode: d.defaultMode,
      }));
      setRows(defaultRows);
    }
  }, [serverSequences]);

  // Modal state (Edit existing or Add new)
  const [modalOpen, setModalOpen] = useState(false);
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [draft, setDraft] = useState<PrefixRow | null>(null);

  const availableTypes = useMemo(() => {
    const existingKeys = new Set(rows.map((r) => r.typeKey));
    return PMS_DOCUMENT_TYPES.filter(
      (d) => (activeTab === 'all' || d.module === activeTab) && !existingKeys.has(d.typeKey),
    );
  }, [rows, activeTab]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (activeTab !== 'all' && r.module !== activeTab) return false;
      if (!q) return true;
      const modLabel = (MODULE_LABELS[r.module] || r.module).toLowerCase();
      const sample = computeLiveSample(r.prefix1, r.prefix2, r.padLength, r.currentVal + 1).toLowerCase();
      return (
        r.label.toLowerCase().includes(q) ||
        (r.prefix1 || '').toLowerCase().includes(q) ||
        modLabel.includes(q) ||
        sample.includes(q)
      );
    });
    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortState.field === 'label') {
        return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) * mult;
      }
      if (sortState.field === 'prefix1') {
        return (a.prefix1 || '').localeCompare(b.prefix1 || '', undefined, { sensitivity: 'base' }) * mult;
      }
      if (sortState.field === 'padLength') {
        return ((Number(a.padLength) || 6) - (Number(b.padLength) || 6)) * mult;
      }
      const modA = MODULE_LABELS[a.module] || a.module;
      const modB = MODULE_LABELS[b.module] || b.module;
      const cmp = modA.localeCompare(modB, undefined, { sensitivity: 'base' }) * mult;
      return cmp !== 0 ? cmp : a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
    });
  }, [rows, activeTab, search, sortState]);

  const showModuleColumn = activeTab === 'all';
  const tableColCount = showModuleColumn ? 7 : 6;

  const openEditModal = (row: PrefixRow) => {
    setIsAddingNew(false);
    setDraft({ ...row });
    setModalOpen(true);
  };

  const openAddModal = () => {
    if (availableTypes.length === 0) {
      toast('All document types are already configured.', { icon: 'ℹ️' });
      return;
    }
    const nextType = availableTypes[0];
    setIsAddingNew(true);
    setDraft({
      rowId: `new_${Date.now()}_${nextType.typeKey}`,
      typeKey: nextType.typeKey,
      label: nextType.label,
      module: nextType.module,
      prefix1: nextType.defaultPrefix1,
      prefix2: nextType.defaultPrefix2,
      padLength: nextType.defaultPad,
      currentVal: 0,
      mode: nextType.defaultMode || (nextType.typeKey === 'tenant' ? 'manual' : undefined),
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setDraft(null);
    setIsAddingNew(false);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!activePropertyId) {
      toast.error('No active property selected in the system');
      return;
    }

    const cleanPrefix = (draft.prefix1 || '').trim().toUpperCase();
    if (!cleanPrefix) {
      toast.error('Prefix is required');
      return;
    }

    const updatedRow: PrefixRow = {
      ...draft,
      prefix1: cleanPrefix,
      padLength: Math.max(3, Math.min(10, Number(draft.padLength) || 6)),
    };

    const nextRows = isAddingNew
      ? [...rows, updatedRow]
      : rows.map((r) => (r.typeKey === updatedRow.typeKey ? updatedRow : r));

    try {
      await bulkSaveSequences({
        locationId: activePropertyId,
        items: nextRows.map((r) => ({
          typeKey: r.typeKey,
          prefix1: (r.prefix1 || '').trim().toUpperCase(),
          prefix2: r.prefix2,
          padLength: Number(r.padLength) || 6,
          mode: r.mode,
        })),
      }).unwrap();
      setRows(nextRows);
      toast.success(`${updatedRow.label} prefix saved for ${activeProperty?.name || 'Active Property'}.`);
      closeModal();
      refetch();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save prefix configuration';
      toast.error(msg);
    }
  };

  const handleResetRow = async (rowToReset: PrefixRow, closeAfter = false) => {
    const docDef = DOC_TYPE_LOOKUP[rowToReset.typeKey];
    const defaultPrefix1 = docDef ? docDef.defaultPrefix1 : rowToReset.typeKey.slice(0, 3).toUpperCase();
    const defaultPrefix2: Prefix2Format = docDef ? docDef.defaultPrefix2 : 'none';
    const defaultPad = docDef ? docDef.defaultPad : 6;

    const confirmed = await confirmDialog(
      `Reset ${rowToReset.label} to default settings (${defaultPrefix1}, None, ${defaultPad} digits)?`,
      {
        title: `Reset ${rowToReset.label} to Default?`,
        confirmText: 'Reset to Default',
        cancelText: 'Cancel',
        danger: false,
      },
    );
    if (!confirmed) return;

    if (activePropertyId) {
      try {
        await deleteSequence({ typeKey: rowToReset.typeKey, locationId: activePropertyId }).unwrap();
      } catch {
        // Continue with local reset
      }
    }

    const defaultMode = docDef?.defaultMode || (rowToReset.typeKey === 'tenant' ? 'manual' : undefined);
    setRows((prev) =>
      prev.map((r) =>
        r.typeKey === rowToReset.typeKey
          ? { ...r, prefix1: defaultPrefix1, prefix2: defaultPrefix2, padLength: defaultPad, mode: defaultMode }
          : r,
      ),
    );
    toast.success(`${rowToReset.label} reset to default.`);
    if (closeAfter) closeModal();
    refetch();
  };

  return (
    <div className="billing-page prefix-setup-page">
      {/* ── Standard PMS Page Header ─────────────────────────── */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Tag size={22} />
          </div>
          <div>
            <h1>Prefix Setup</h1>
            <p>
              {isLoading ? (
                <span
                  className="pms-skeleton-line"
                  style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                />
              ) : (
                `${filteredRows.length} total`
              )}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          {availableTypes.length > 0 && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={openAddModal}
            >
              New
            </button>
          )}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* ── Module Tabs ─────────────────────────────────────── */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'all' ? 'active' : ''}`}
          onClick={() => setActiveTab('all')}
        >
          All
        </button>
        {MODULE_OPTIONS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`tab ${activeTab === m.id ? 'active' : ''}`}
            onClick={() => setActiveTab(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* ── Search Toolbar ──────────────────────────────────── */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput value={search} onChange={setSearch} />
        </div>
      </div>

      {/* ── Clean Standard PMS Table (Click to Edit) ────────── */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table prefix-billing-table">
            <thead>
              <tr>
                <th
                  style={{ width: showModuleColumn ? '26%' : '32%' }}
                  aria-sort={getAriaSort(sortState?.field === 'label' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Document Type"
                    order={sortState?.field === 'label' ? sortState.order : null}
                    onClick={() => handleToggleSort('label')}
                  />
                </th>
                {showModuleColumn && (
                  <th
                    style={{ width: '15%' }}
                    aria-sort={getAriaSort(sortState?.field === 'module' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Module"
                      order={sortState?.field === 'module' ? sortState.order : null}
                      onClick={() => handleToggleSort('module')}
                    />
                  </th>
                )}
                <th
                  style={{ width: showModuleColumn ? '12%' : '14%' }}
                  aria-sort={getAriaSort(sortState?.field === 'prefix1' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Prefix"
                    order={sortState?.field === 'prefix1' ? sortState.order : null}
                    onClick={() => handleToggleSort('prefix1')}
                  />
                </th>
                <th style={{ width: showModuleColumn ? '14%' : '16%' }}>Date Prefix</th>
                <th
                  className="text-center"
                  style={{ width: showModuleColumn ? '10%' : '12%' }}
                  aria-sort={getAriaSort(sortState?.field === 'padLength' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Digits"
                    order={sortState?.field === 'padLength' ? sortState.order : null}
                    onClick={() => handleToggleSort('padLength')}
                    kind="number"
                    align="center"
                  />
                </th>
                <th style={{ width: showModuleColumn ? '18%' : '21%' }}>Preview</th>
                <th className="text-center" style={{ width: 52 }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={tableColCount} />
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={tableColCount} className="billing-empty" style={{ padding: '36px 16px', textAlign: 'center' }}>
                    <div style={{ marginBottom: 12, fontSize: 14, color: 'var(--text-secondary)' }}>
                      No prefix configurations match your search.
                    </div>
                    <button
                      type="button"
                      className="pms-act-btn pms-act-btn--outline"
                      onClick={() => setSearch('')}
                    >
                      Reset Search
                    </button>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const sample = computeLiveSample(row.prefix1, row.prefix2, row.padLength, row.currentVal + 1);
                  const isModified = isRowModified(row);

                  return (
                    <tr key={row.rowId}>
                      <td>
                        <div className="prefix-type-cell">
                          <button
                            type="button"
                            className="user-name-link prefix-doc-link"
                            onClick={() => openEditModal(row)}
                            title={`Edit ${row.label} prefix`}
                          >
                            {row.label}
                          </button>
                          {isModified && (
                            <span
                              className="prefix-modified-dot"
                              title="Modified from system default"
                            >
                              Modified
                            </span>
                          )}
                        </div>
                      </td>

                      {showModuleColumn && (
                        <td>
                          <span className="prefix-module-text">
                            {MODULE_LABELS[row.module] || row.module}
                          </span>
                        </td>
                      )}

                      <td>
                        <span className="prefix-code-text">{row.prefix1}</span>
                      </td>

                      <td>
                        <span className={`prefix-date-text${row.prefix2 === 'none' ? ' is-none' : ''}`}>
                          {DATE_PREFIX_LABELS[row.prefix2] || '—'}
                        </span>
                      </td>

                      <td className="text-center">
                        <span className="prefix-digits-text">{row.padLength}</span>
                      </td>

                      <td>
                        <span className="prefix-preview-text">{sample}</span>
                      </td>

                      <td className="text-center">
                        {isModified && (
                          <button
                            type="button"
                            className="btn-icon prefix-row-reset-btn"
                            onClick={() => handleResetRow(row)}
                            title={`Reset ${row.label} to default`}
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* ── Edit / New Prefix Modal ─────────────────────────── */}
      {modalOpen && draft && (
        <div className="ud-modal-overlay" onClick={closeModal}>
          <div className="ud-modal-box prefix-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>{isAddingNew ? 'New Prefix Configuration' : `Edit Prefix — ${draft.label}`}</h2>
                <p>
                  {isAddingNew
                    ? 'Configure document numbering format for the active property'
                    : `${MODULE_LABELS[draft.module] || draft.module} · ${activeProperty?.name || 'Active Property'}`}
                </p>
              </div>
              <button type="button" className="ud-modal-close" onClick={closeModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveModal}>
              <div className="ud-modal-body prefix-modal-body">
                {isAddingNew && (
                  <div className="ud-ov-field">
                    <label>Document Type <span className="req">*</span></label>
                    <select
                      className="ud-ov-input"
                      value={draft.typeKey}
                      onChange={(e) => {
                        const def = DOC_TYPE_LOOKUP[e.target.value];
                        if (!def) return;
                        setDraft({
                          ...draft,
                          typeKey: def.typeKey,
                          label: def.label,
                          module: def.module,
                          prefix1: def.defaultPrefix1,
                          prefix2: def.defaultPrefix2,
                          padLength: def.defaultPad,
                          mode: def.defaultMode || (def.typeKey === 'tenant' ? 'manual' : undefined),
                        });
                      }}
                    >
                      {availableTypes.map((d) => (
                        <option key={d.typeKey} value={d.typeKey}>
                          {d.label} ({MODULE_LABELS[d.module] || d.module})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="prefix-modal-grid">
                  <div className="ud-ov-field">
                    <label>Prefix <span className="req">*</span></label>
                    <input
                      type="text"
                      className="ud-ov-input prefix-modal-mono"
                      maxLength={10}
                      placeholder="e.g. INV"
                      value={draft.prefix1}
                      autoFocus
                      onChange={(e) => {
                        const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
                        setDraft({ ...draft, prefix1: clean });
                      }}
                    />
                  </div>

                  <div className="ud-ov-field">
                    <label>Date Prefix</label>
                    <select
                      className="ud-ov-input"
                      value={draft.prefix2}
                      onChange={(e) => setDraft({ ...draft, prefix2: e.target.value as Prefix2Format })}
                    >
                      <option value="none">None</option>
                      <option value="yymm">YYMM</option>
                      <option value="mmyy">MMYY</option>
                    </select>
                  </div>

                  <div className="ud-ov-field">
                    <label>Digits (3–10)</label>
                    <input
                      type="number"
                      className="ud-ov-input"
                      min={3}
                      max={10}
                      value={draft.padLength}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          padLength: Math.max(3, Math.min(10, parseInt(e.target.value, 10) || 6)),
                        })
                      }
                    />
                  </div>
                </div>

                {draft.typeKey === 'tenant' && (
                  <div className="ud-ov-field">
                    <label>Numbering Mode</label>
                    <div className="prefix-mode-segmented">
                      <button
                        type="button"
                        className={`prefix-seg-btn${(draft.mode || 'manual') === 'auto' ? ' active' : ''}`}
                        onClick={() => setDraft({ ...draft, mode: 'auto' })}
                      >
                        Auto-Generate
                      </button>
                      <button
                        type="button"
                        className={`prefix-seg-btn${(draft.mode || 'manual') === 'manual' ? ' active' : ''}`}
                        onClick={() => setDraft({ ...draft, mode: 'manual' })}
                      >
                        Manual Entry
                      </button>
                    </div>
                  </div>
                )}

                <div className="prefix-modal-preview">
                  <span className="prefix-modal-preview-label">Next Document Preview</span>
                  <span className="prefix-modal-preview-val">
                    {computeLiveSample(draft.prefix1, draft.prefix2, draft.padLength, draft.currentVal + 1)}
                  </span>
                </div>
              </div>

              <div className="ud-modal-footer prefix-modal-footer">
                {!isAddingNew && isRowModified(draft) ? (
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline prefix-modal-reset"
                    onClick={() => handleResetRow(draft, true)}
                  >
                    Reset Default
                  </button>
                ) : (
                  <span />
                )}
                <div className="prefix-modal-footer-right">
                  <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeModal}>
                    Cancel
                  </button>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isSaving}>
                    {isSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
