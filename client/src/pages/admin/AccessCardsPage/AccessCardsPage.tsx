import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, addMonths, addYears } from 'date-fns';
import {
  useGetAccessCardsQuery,
  useIssueAccessCardMutation,
  useUpdateAccessCardMutation,
  useGetResidentsByPropertyQuery,
  type AccessCard,
} from '../../../store/api/portalApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import {
  SortHeaderButton,
  cycleSortState,
  getAriaSort,
  type SortState,
} from '../../../components/common/SortHeaderButton';
import {
  useTableSettings,
  TableSettingsButton,
  type TableColumnDef,
} from '../../../components/common/TableSettings';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import {
  Plus,
  CreditCard,
  Edit2,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import '../BillingPage/BillingPage.css';
import './AccessCardsPage.css';

const PAGE_SIZE = 25;
const CARD_NUMBER_MAX_LEN = 32;

const CARD_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'suspended', label: 'Suspended' },
      { value: 'cancelled', label: 'Cancelled' },
      { value: 'lost', label: 'Lost' },
    ],
  },
  {
    key: 'cardType',
    label: 'Card Type',
    options: [
      { value: 'rfid', label: 'RFID' },
      { value: 'nfc', label: 'NFC' },
      { value: 'qr', label: 'QR Code' },
      { value: 'barcode', label: 'Barcode' },
    ],
  },
];

const TABLE_COLUMNS: TableColumnDef[] = [
  { key: 'cardNumber', label: 'Card Number', required: true },
  { key: 'cardType', label: 'Card Type' },
  { key: 'resident', label: 'Resident' },
  { key: 'residentType', label: 'Resident Type' },
  { key: 'issuedAt', label: 'Issued' },
  { key: 'expiresAt', label: 'Expires' },
  { key: 'status', label: 'Status' },
];

type SortField = 'cardNumber' | 'cardType' | 'resident' | 'residentType' | 'issuedAt' | 'expiresAt' | 'status';

function formatResidentType(type?: string | null): string {
  if (!type) return '—';
  return type
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function mapCardStatusClass(status: string): string {
  switch (status) {
    case 'active':
      return 'paid';
    case 'suspended':
      return 'partially_paid';
    case 'lost':
      return 'overdue';
    default:
      return 'draft';
  }
}

function formatResidentName(r?: { firstName?: string | null; lastName?: string | null } | null): string {
  if (!r) return '—';
  const last = (r.lastName || '').trim();
  const first = (r.firstName || '').trim();
  return last || first || '—';
}

function isDatePast(dateStr?: string | null): boolean {
  if (!dateStr) return false;
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  return dateStr.split('T')[0] < todayStr;
}

function ExpiryPresetBar({
  value,
  leaseEndDate,
  onChange,
}: {
  value: string;
  leaseEndDate?: string | null;
  onChange: (next: string) => void;
}) {
  const plus3m = format(addMonths(new Date(), 3), 'yyyy-MM-dd');
  const plus6m = format(addMonths(new Date(), 6), 'yyyy-MM-dd');
  const plus1y = format(addYears(new Date(), 1), 'yyyy-MM-dd');

  const chips: Array<{ label: string; target: string }> = [
    ...(leaseEndDate ? [{ label: 'Lease End', target: leaseEndDate }] : []),
    { label: '+3M', target: plus3m },
    { label: '+6M', target: plus6m },
    { label: '+1Y', target: plus1y },
    { label: 'No Expiry', target: '' },
  ];

  return (
    <div className="ac-expiry-presets">
      {chips.map((c) => (
        <button
          key={c.label}
          type="button"
          className={`ac-preset-chip${value === c.target ? ' is-active' : ''}`}
          onClick={() => onChange(c.target)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export default function AccessCardsPage() {
  const navigate = useNavigate();
  const canWrite = usePermission('community-access-cards.write');
  const selectedProperty = useSelectedPropertyFilter();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<SortField> | null>({
    field: 'issuedAt',
    order: 'desc',
  });
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [editCard, setEditCard] = useState<AccessCard | null>(null);

  const tableSettings = useTableSettings('resident-access-cards', TABLE_COLUMNS);
  const isColVisible = (key: string) => tableSettings.visibleKeys.includes(key);

  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const properties = propertiesData?.data || [];
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const scopeProperties = scopeData?.data || [];
  const resolvedPropertyId = selectedProperty || scopeProperties[0]?.id || properties[0]?.id || '';

  useEffect(() => {
    setPage(1);
  }, [selectedProperty]);

  const { data, isLoading } = useGetAccessCardsQuery({
    propertyId: selectedProperty || undefined,
    status: statusFilter || undefined,
    cardType: typeFilter || undefined,
    search: search || undefined,
    page,
    limit: PAGE_SIZE,
  });

  const [issueCard, { isLoading: issuing }] = useIssueAccessCardMutation();
  const [updateCard, { isLoading: updating }] = useUpdateAccessCardMutation();

  const rawItems = data?.data || [];
  const meta = data?.meta;
  const totalCount = meta?.total ?? rawItems.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const startItem = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(page * PAGE_SIZE, totalCount);

  const sortedItems = useMemo(() => {
    if (!sortState) return rawItems;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...rawItems].sort((a, b) => {
      switch (sortState.field) {
        case 'cardNumber':
          return (a.cardNumber || '').localeCompare(b.cardNumber || '') * dir;
        case 'cardType':
          return (a.cardType || '').localeCompare(b.cardType || '') * dir;
        case 'resident':
          return formatResidentName(a.resident).localeCompare(formatResidentName(b.resident)) * dir;
        case 'residentType':
          return formatResidentType(a.resident?.residentType).localeCompare(formatResidentType(b.resident?.residentType)) * dir;
        case 'expiresAt':
          return ((a.expiresAt ? new Date(a.expiresAt).getTime() : 0) - (b.expiresAt ? new Date(b.expiresAt).getTime() : 0)) * dir;
        case 'status':
          return (a.status || '').localeCompare(b.status || '') * dir;
        case 'issuedAt':
        default:
          return ((a.issuedAt ? new Date(a.issuedAt).getTime() : 0) - (b.issuedAt ? new Date(b.issuedAt).getTime() : 0)) * dir;
      }
    });
  }, [rawItems, sortState]);

  const visibleColCount = tableSettings.visibleKeys.length + (canWrite ? 1 : 0);

  return (
    <div className="billing-page ac-page">
      {/* Standard Header + Top-Right Action Bar */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <CreditCard size={22} />
          </div>
          <div>
            <h1>Resident Access Cards</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="community-access-cards.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowIssueModal(true)}
            >
              <Plus size={15} />
              <span>New</span>
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Standard Filter Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            id="access-cards-search"
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Search..."
          />
          <AddFilterBar
            fields={CARD_FILTER_FIELDS}
            values={{ status: statusFilter, cardType: typeFilter }}
            onChange={(key, value) => {
              if (key === 'status') setStatusFilter(value);
              if (key === 'cardType') setTypeFilter(value);
              setPage(1);
            }}
            onClearAll={() => {
              setStatusFilter('');
              setTypeFilter('');
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Standard PMS Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table" id="access-cards-table">
            <thead>
              <tr>
                <th style={{ width: 170 }} aria-sort={getAriaSort(sortState?.field === 'cardNumber' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Card Number"
                    order={sortState?.field === 'cardNumber' ? sortState.order : null}
                    onClick={() => setSortState((prev) => cycleSortState(prev, 'cardNumber'))}
                    kind="text"
                    align="left"
                  />
                </th>
                {isColVisible('cardType') && (
                  <th style={{ width: 115 }} aria-sort={getAriaSort(sortState?.field === 'cardType' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Card Type"
                      order={sortState?.field === 'cardType' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'cardType'))}
                      kind="text"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('resident') && (
                  <th style={{ minWidth: 180 }} aria-sort={getAriaSort(sortState?.field === 'resident' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Resident"
                      order={sortState?.field === 'resident' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'resident'))}
                      kind="text"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('residentType') && (
                  <th style={{ width: 145 }} aria-sort={getAriaSort(sortState?.field === 'residentType' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Resident Type"
                      order={sortState?.field === 'residentType' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'residentType'))}
                      kind="text"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('issuedAt') && (
                  <th style={{ width: 135 }} aria-sort={getAriaSort(sortState?.field === 'issuedAt' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Issued"
                      order={sortState?.field === 'issuedAt' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'issuedAt'))}
                      kind="date"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('expiresAt') && (
                  <th style={{ width: 135 }} aria-sort={getAriaSort(sortState?.field === 'expiresAt' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Expires"
                      order={sortState?.field === 'expiresAt' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'expiresAt'))}
                      kind="date"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('status') && (
                  <th className="text-center" style={{ width: 120 }} aria-sort={getAriaSort(sortState?.field === 'status' ? sortState.order : null)}>
                    <SortHeaderButton
                      label="Status"
                      order={sortState?.field === 'status' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'status'))}
                      kind="text"
                      align="center"
                    />
                  </th>
                )}
                {canWrite && (
                  <th className="text-right" style={{ width: 84 }}>
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleColCount} />
              ) : sortedItems.length === 0 ? (
                <tr>
                  <td colSpan={visibleColCount}>
                    <div className="billing-empty">No access cards found.</div>
                  </td>
                </tr>
              ) : (
                sortedItems.map((card) => {
                  const isExpired = isDatePast(card.expiresAt);
                  const displayStatus = card.status === 'active' && isExpired ? 'expired' : card.status;
                  return (
                    <tr key={card.id}>
                      <td>
                        {canWrite ? (
                          <span className="user-name-link ac-card-code" onClick={() => setEditCard(card)}>
                            {card.cardNumber}
                          </span>
                        ) : (
                          <span className="ac-card-code">{card.cardNumber}</span>
                        )}
                      </td>
                      {isColVisible('cardType') && (
                        <td>
                          <span className="inv-status inv-status--sent">
                            {(card.cardType || 'rfid').toUpperCase()}
                          </span>
                        </td>
                      )}
                      {isColVisible('resident') && (
                        <td>
                          <span className="cell-primary">{formatResidentName(card.resident)}</span>
                        </td>
                      )}
                      {isColVisible('residentType') && (
                        <td className="text-muted">
                          {formatResidentType(card.resident?.residentType)}
                        </td>
                      )}
                      {isColVisible('issuedAt') && (
                        <td style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {card.issuedAt ? format(new Date(card.issuedAt), 'yyyy-MM-dd') : '—'}
                        </td>
                      )}
                      {isColVisible('expiresAt') && (
                        <td style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {card.expiresAt ? (
                            <span className={isExpired ? 'ac-expired-date' : undefined}>
                              {format(new Date(card.expiresAt), 'yyyy-MM-dd')}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      )}
                      {isColVisible('status') && (
                        <td className="text-center">
                          <span className={`inv-status inv-status--${displayStatus === 'expired' ? 'overdue' : mapCardStatusClass(card.status)}`}>
                            {displayStatus}
                          </span>
                        </td>
                      )}
                      {canWrite && (
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn-icon"
                            onClick={() => setEditCard(card)}
                            title="Edit"
                          >
                            <Edit2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {totalCount > PAGE_SIZE && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">
                {startItem}–{endItem} of {totalCount}
              </span>
            </div>
            <div className="page-btns">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                title="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Issue Modal */}
      {showIssueModal && (
        <IssueCardModal
          propertyId={resolvedPropertyId}
          submitting={issuing}
          onClose={() => setShowIssueModal(false)}
          onSubmit={async (formData) => {
            try {
              await issueCard(formData).unwrap();
              toast.success('Access card issued');
              setShowIssueModal(false);
            } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
              toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to issue card');
            }
          }}
        />
      )}

      {/* Edit Modal */}
      {editCard && (
        <EditCardModal
          card={editCard}
          saving={updating}
          onClose={() => setEditCard(null)}
          onSave={async (updates) => {
            try {
              await updateCard({ id: editCard.id, ...updates }).unwrap();
              toast.success('Access card updated');
              setEditCard(null);
            } catch {
              toast.error('Failed to update card');
            }
          }}
        />
      )}
    </div>
  );
}

function IssueCardModal({
  propertyId,
  submitting,
  onClose,
  onSubmit,
}: {
  propertyId: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (data: {
    residentId: string;
    propertyId: string;
    cardNumber: string;
    cardType: string;
    expiresAt?: string;
    notes?: string;
  }) => void;
}) {
  const [form, setForm] = useState({
    residentId: '',
    cardNumber: '',
    cardType: 'rfid',
    expiresAt: '',
    notes: '',
  });
  const [comboQuery, setComboQuery] = useState('');
  const [comboOpen, setComboOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const comboRef = useRef<HTMLDivElement>(null);

  const { data: residents = [] } = useGetResidentsByPropertyQuery(
    { propertyId, limit: 200 },
    { skip: !propertyId },
  );

  const selectedResident = useMemo(
    () => residents.find((r) => r.id === form.residentId) || null,
    [residents, form.residentId],
  );

  useEffect(() => {
    if (!comboOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) {
        setComboOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setComboOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [comboOpen]);

  const filteredResidents = useMemo(() => {
    const q = comboQuery.trim().toLowerCase();
    if (!q) return residents;
    return residents.filter((r) =>
      `${r.firstName || ''} ${r.lastName || ''} ${r.unit?.unitNumber || ''} ${r.residentType || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [residents, comboQuery]);

  const formatOptionLabel = (r: {
    firstName?: string | null;
    lastName?: string | null;
    unit?: { unitNumber?: string } | null;
  }) => {
    const name = formatResidentName(r);
    return r.unit?.unitNumber ? `${name} — Unit ${r.unit.unitNumber}` : name;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!propertyId) {
      toast.error('No active property selected');
      return;
    }
    if (!form.residentId || !form.cardNumber.trim() || form.cardNumber.trim().length > CARD_NUMBER_MAX_LEN) return;
    onSubmit({
      residentId: form.residentId,
      propertyId,
      cardNumber: form.cardNumber.trim(),
      cardType: form.cardType,
      expiresAt: form.expiresAt || undefined,
      notes: form.notes.trim() || undefined,
    });
  };

  return (
    <div className="ac-modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="ac-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ac-modal-head">
          <h2>New Access Card</h2>
          <button type="button" className="ac-modal-close" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSave} noValidate>
          <div className="ac-modal-body">
            <div className="ac-form-grid">
              <div className="ac-field ac-field--full">
                <label htmlFor="ac-resident">Resident *</label>
                <div className="ac-combo" ref={comboRef}>
                  <div className="ac-combo-input-wrap">
                    <input
                      id="ac-resident"
                      type="text"
                      role="combobox"
                      aria-expanded={comboOpen}
                      aria-autocomplete="list"
                      className={`ac-input ac-combo-input${submitted && !form.residentId ? ' input-error' : ''}`}
                      placeholder="Search or select resident..."
                      value={comboOpen ? comboQuery : selectedResident ? formatOptionLabel(selectedResident) : comboQuery}
                      onFocus={() => {
                        setComboOpen(true);
                        if (selectedResident) setComboQuery('');
                      }}
                      onChange={(e) => {
                        setComboQuery(e.target.value);
                        if (form.residentId) setForm((prev) => ({ ...prev, residentId: '' }));
                        if (!comboOpen) setComboOpen(true);
                      }}
                      autoComplete="off"
                    />
                    <div className="ac-combo-controls">
                      {(form.residentId || comboQuery) && (
                        <button
                          type="button"
                          className="ac-combo-clear"
                          title="Clear"
                          aria-label="Clear resident"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, residentId: '' }));
                            setComboQuery('');
                            setComboOpen(true);
                          }}
                        >
                          <X size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="ac-combo-toggle"
                        aria-label="Toggle residents list"
                        onClick={() => setComboOpen((o) => !o)}
                      >
                        <ChevronDown size={15} />
                      </button>
                    </div>
                  </div>

                  {comboOpen && (
                    <div className="ac-combo-dropdown" role="listbox">
                      {residents.length === 0 ? (
                        <div className="ac-combo-empty">
                          No residents found. Enable Portal Access on a Tenant first.
                        </div>
                      ) : filteredResidents.length === 0 ? (
                        <div className="ac-combo-empty">No matching residents</div>
                      ) : (
                        filteredResidents.map((r) => {
                          const isSelected = r.id === form.residentId;
                          return (
                            <button
                              key={r.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={`ac-combo-option${isSelected ? ' is-selected' : ''}`}
                              onClick={() => {
                                setForm((prev) => ({
                                  ...prev,
                                  residentId: r.id,
                                  expiresAt: r.leaseEndDate || prev.expiresAt,
                                }));
                                setComboQuery('');
                                setComboOpen(false);
                              }}
                            >
                              <span className="ac-combo-opt-main">
                                <span className="ac-combo-opt-name">{formatResidentName(r)}</span>
                                <span className="ac-combo-opt-meta">
                                  {r.unit?.unitNumber ? `Unit ${r.unit.unitNumber} · ` : ''}
                                  {(r.residentType || 'resident').replace(/_/g, ' ')}
                                </span>
                              </span>
                              {isSelected && <Check size={14} />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
                {submitted && !form.residentId && (
                  <span className="field-error-text">Resident is required</span>
                )}
              </div>

              <div className="ac-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label htmlFor="ac-number">Card Number *</label>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    {form.cardNumber.length}/{CARD_NUMBER_MAX_LEN}
                  </span>
                </div>
                <input
                  id="ac-number"
                  type="text"
                  maxLength={CARD_NUMBER_MAX_LEN}
                  value={form.cardNumber}
                  onChange={(e) => setForm({ ...form, cardNumber: e.target.value.slice(0, CARD_NUMBER_MAX_LEN) })}
                  placeholder="e.g. RF-00123"
                  className={`ac-input${submitted && !form.cardNumber.trim() ? ' input-error' : ''}`}
                />
                {submitted && !form.cardNumber.trim() && (
                  <span className="field-error-text">Card number is required</span>
                )}
              </div>

              <div className="ac-field">
                <label htmlFor="ac-type">Card Type</label>
                <select
                  id="ac-type"
                  value={form.cardType}
                  onChange={(e) => setForm({ ...form, cardType: e.target.value })}
                  className="ac-select"
                >
                  <option value="rfid">RFID</option>
                  <option value="nfc">NFC</option>
                  <option value="qr">QR Code</option>
                  <option value="barcode">Barcode</option>
                </select>
              </div>

              <div className="ac-field ac-field--full">
                <label htmlFor="ac-expiry">Expiry Date</label>
                <input
                  id="ac-expiry"
                  type="date"
                  className="ac-input"
                  value={form.expiresAt}
                  onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
                />
                <ExpiryPresetBar
                  value={form.expiresAt}
                  leaseEndDate={selectedResident?.leaseEndDate}
                  onChange={(next) => setForm((prev) => ({ ...prev, expiresAt: next }))}
                />
              </div>

              <div className="ac-field ac-field--full">
                <label htmlFor="ac-notes">Notes</label>
                <textarea
                  id="ac-notes"
                  className="ac-textarea"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  rows={2}
                  placeholder="Optional notes..."
                />
              </div>
            </div>
          </div>

          <div className="ac-modal-foot">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="pms-act-btn pms-act-btn--primary"
              disabled={submitting}
            >
              {submitting && <Loader2 size={14} className="spin" />}
              <span>{submitting ? 'Issuing...' : 'Issue Card'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditCardModal({
  card,
  saving,
  onClose,
  onSave,
}: {
  card: AccessCard;
  saving: boolean;
  onClose: () => void;
  onSave: (updates: { status?: string; notes?: string; expiresAt?: string }) => void;
}) {
  const [status, setStatus] = useState(card.status);
  const [notes, setNotes] = useState(card.notes || '');
  const [expiresAt, setExpiresAt] = useState(card.expiresAt ? card.expiresAt.split('T')[0] : '');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      status: status !== card.status ? status : undefined,
      notes: notes !== (card.notes || '') ? notes : undefined,
      expiresAt:
        expiresAt !== (card.expiresAt?.split('T')[0] || '')
          ? expiresAt || undefined
          : undefined,
    });
  };

  return (
    <div className="ac-modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="ac-modal ac-modal--sm" onClick={(e) => e.stopPropagation()}>
        <div className="ac-modal-head">
          <div>
            <h2>Edit Access Card — {card.cardNumber}</h2>
            <p className="ac-modal-sub">{formatResidentName(card.resident)}</p>
          </div>
          <button type="button" className="ac-modal-close" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="ac-modal-body">
            <div className="ac-field">
              <label htmlFor="ac-edit-status">Status</label>
              <select
                id="ac-edit-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="ac-select"
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="cancelled">Cancelled</option>
                <option value="lost">Lost</option>
              </select>
            </div>

            <div className="ac-field">
              <label htmlFor="ac-edit-expiry">Expiry Date</label>
              <input
                id="ac-edit-expiry"
                type="date"
                className="ac-input"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
              <ExpiryPresetBar
                value={expiresAt}
                onChange={setExpiresAt}
              />
            </div>

            <div className="ac-field">
              <label htmlFor="ac-edit-notes">Notes</label>
              <textarea
                id="ac-edit-notes"
                className="ac-textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>

          <div className="ac-modal-foot">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="pms-act-btn pms-act-btn--primary"
              disabled={saving}
            >
              {saving && <Loader2 size={14} className="spin" />}
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
