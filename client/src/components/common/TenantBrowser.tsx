import { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Search, X, Users, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useGetTenantsQuery, type TenantListItem } from '../../store/api/tenantsApi';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import './TenantBrowser.css';

export interface TenantBrowserItem {
  id: string;
  tenantCode?: string | null;
  name: string;
  mobile?: string | null;
  idNumber?: string | null;
  /** Optional unit badge shown beside name (e.g. active lease tenant selector) */
  unitNumber?: string | null;
}

export function tenantToBrowserItem(
  t: Pick<
    TenantListItem,
    'id' | 'tenantType' | 'firstName' | 'lastName' | 'companyName' | 'displayName' | 'mobile' | 'idNumber'
  > & { code?: string | null },
): TenantBrowserItem {
  const isCompany = t.tenantType === 'company' || t.tenantType === 'corporate';
  const tenantCode = (t.code || t.firstName || '').trim() || null;
  const name = isCompany
    ? (t.companyName || t.lastName || t.displayName || t.firstName || '').trim()
    : (t.lastName || t.displayName || t.firstName || '').trim();
  return {
    id: t.id,
    tenantCode,
    name: name || tenantCode || '—',
    mobile: t.mobile || null,
    idNumber: t.idNumber || null,
  };
}

export interface TenantBrowserProps {
  id?: string;
  value: string;
  /** Fallback display name when value isn't in the current page of server results */
  selectedLabel?: string;
  onChange: (id: string, item?: TenantBrowserItem | null) => void;
  /**
   * Optional pre-loaded items. When omitted, TenantBrowser queries GET /tenants
   * with server-side search & pagination automatically while the modal is open.
   */
  items?: TenantBrowserItem[];
  /** Server-mode filter: propertyId */
  propertyId?: string;
  /** Server-mode filter: kycStatus (e.g. 'verified') */
  kycStatus?: string;
  /** Server-mode filter: isBlacklisted (e.g. false) */
  isBlacklisted?: boolean;
  /** Hide a specific tenant ID from results (e.g. Merge Tenant) */
  excludeId?: string;
  /** 'field' (38px form input) | 'filter' (compact toolbar filter) */
  variant?: 'field' | 'filter';
  placeholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  error?: boolean;
  clearable?: boolean;
  modalTitle?: string;
  className?: string;
}

const PAGE_SIZE = 20;

export function TenantBrowser({
  id,
  value,
  selectedLabel,
  onChange,
  items,
  propertyId,
  kycStatus,
  isBlacklisted,
  excludeId,
  variant = 'field',
  placeholder = 'Select tenant…',
  emptyMessage = 'No tenants found',
  disabled = false,
  error = false,
  clearable = true,
  modalTitle = 'Browse Tenants',
  className = '',
}: TenantBrowserProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [cachedSelection, setCachedSelection] = useState<TenantBrowserItem | null>(null);

  const isClientMode = items !== undefined;
  const debouncedSearch = useDebouncedValue(search, 250);

  // Reset page when search or scope changes
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, propertyId, kycStatus, isBlacklisted, open]);

  // Server-side fetch only when in server mode and (modal is open OR we have a value without label)
  const shouldFetchServer = !isClientMode && (open || (Boolean(value) && !selectedLabel && cachedSelection?.id !== value));

  const { data: serverData, isFetching: serverFetching } = useGetTenantsQuery(
    {
      search: debouncedSearch.trim() || undefined,
      propertyId: propertyId || undefined,
      kycStatus: kycStatus || undefined,
      isBlacklisted,
      page,
      limit: PAGE_SIZE,
    },
    { skip: !shouldFetchServer },
  );

  // Build visible page rows & totals
  const { pageItems, totalCount, totalPages } = useMemo(() => {
    if (isClientMode) {
      const q = search.trim().toLowerCase();
      const filtered = (items || []).filter((t) => {
        if (excludeId && t.id === excludeId) return false;
        if (!q) return true;
        return (
          (t.tenantCode || '').toLowerCase().includes(q) ||
          (t.name || '').toLowerCase().includes(q) ||
          (t.mobile || '').toLowerCase().includes(q) ||
          (t.idNumber || '').toLowerCase().includes(q) ||
          (t.unitNumber || '').toLowerCase().includes(q)
        );
      });
      const total = filtered.length;
      const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const safePage = Math.min(page, pages);
      return {
        pageItems: filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
        totalCount: total,
        totalPages: pages,
      };
    }

    const mapped = (serverData?.data || [])
      .filter((t) => !excludeId || t.id !== excludeId)
      .map(tenantToBrowserItem);
    const total = serverData?.meta?.total ?? mapped.length;
    const pages = Math.max(1, serverData?.meta?.totalPages ?? Math.ceil(total / PAGE_SIZE));
    return {
      pageItems: mapped,
      totalCount: total,
      totalPages: pages,
    };
  }, [isClientMode, items, search, excludeId, page, serverData]);

  // Resolve selected item for display
  const selectedItem = useMemo<TenantBrowserItem | null>(() => {
    if (!value) return null;
    if (isClientMode) {
      return (items || []).find((t) => t.id === value) ?? null;
    }
    const fromServer = (serverData?.data || []).find((t) => t.id === value);
    if (fromServer) return tenantToBrowserItem(fromServer);
    if (cachedSelection && cachedSelection.id === value) return cachedSelection;
    return null;
  }, [value, isClientMode, items, serverData, cachedSelection]);

  // Clear cached selection if parent clears value
  useEffect(() => {
    if (!value) setCachedSelection(null);
  }, [value]);

  const displayName = selectedItem
    ? selectedItem.unitNumber
      ? `${selectedItem.name} (${selectedItem.unitNumber})`
      : selectedItem.name
    : value
      ? selectedLabel || 'Selected tenant'
      : '';

  const tooltip = selectedItem
    ? [selectedItem.tenantCode, selectedItem.name, selectedItem.unitNumber ? `Unit ${selectedItem.unitNumber}` : '']
        .filter(Boolean)
        .join(' — ')
    : displayName || placeholder;

  const handleOpen = () => {
    if (disabled) return;
    setSearch('');
    setPage(1);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const safeCurrentPage = Math.min(page, totalPages);
  const startIdx = totalCount === 0 ? 0 : (safeCurrentPage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(safeCurrentPage * PAGE_SIZE, totalCount);

  const modalNode = open
    ? createPortal(
        <div
          className="tb-overlay"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div
            className="tb-modal"
            role="dialog"
            aria-modal="true"
            aria-label={modalTitle}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="tb-modal-header">
              <h3 className="tb-modal-title">
                <Users size={16} />
                {modalTitle}
              </h3>
              <button
                type="button"
                className="tb-close-btn"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="tb-modal-body">
              <div className="tb-toolbar">
                <div className="tb-search-box">
                  <Search size={14} />
                  <input
                    autoFocus
                    type="text"
                    placeholder="Search by Tenant ID, name, mobile, or ID number…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <button
                      type="button"
                      className="tb-search-clear"
                      onClick={() => setSearch('')}
                      title="Clear search"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="tb-list-wrap">
                <table className="tb-table">
                  <thead>
                    <tr>
                      <th style={{ width: '18%' }}>Tenant ID</th>
                      <th>Name</th>
                      <th style={{ width: '20%' }}>Mobile</th>
                      <th style={{ width: '22%' }}>ID Number</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!isClientMode && serverFetching && pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="tb-empty">
                          Loading tenants…
                        </td>
                      </tr>
                    ) : pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="tb-empty">
                          {search.trim() ? 'No tenants match your search' : emptyMessage}
                        </td>
                      </tr>
                    ) : (
                      pageItems.map((t) => {
                        const isSel = t.id === value;
                        return (
                          <tr
                            key={t.id}
                            className={`tb-row ${isSel ? 'is-selected' : ''}`}
                            onClick={() => {
                              setCachedSelection(t);
                              onChange(t.id, t);
                              setOpen(false);
                            }}
                          >
                            <td>
                              {t.tenantCode ? (
                                <span className="tb-code-pill">{t.tenantCode}</span>
                              ) : (
                                <span className="tb-muted">—</span>
                              )}
                            </td>
                            <td>
                              <div className="tb-name-cell">
                                <span className="tb-name-main">{t.name}</span>
                                {t.unitNumber && <span className="tb-unit-pill">{t.unitNumber}</span>}
                                {isSel && <Check size={14} className="tb-check-icon" />}
                              </div>
                            </td>
                            <td className="tb-mono">
                              {t.mobile || <span className="tb-muted">—</span>}
                            </td>
                            <td className="tb-mono">
                              {t.idNumber || <span className="tb-muted">—</span>}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="tb-modal-footer">
                <span className="tb-count-hint">
                  {totalCount > 0
                    ? `Showing ${startIdx}–${endIdx} of ${totalCount} tenant${totalCount === 1 ? '' : 's'}`
                    : '0 tenants'}
                </span>

                <div className="tb-footer-right">
                  {clearable && value && (
                    <button
                      type="button"
                      className="tb-clear-selection-btn"
                      onClick={() => {
                        setCachedSelection(null);
                        onChange('', null);
                        setOpen(false);
                      }}
                    >
                      <X size={13} /> Clear
                    </button>
                  )}

                  {totalPages > 1 && (
                    <div className="tb-page-btns">
                      <button
                        type="button"
                        disabled={safeCurrentPage <= 1 || (!isClientMode && serverFetching)}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        title="Previous page"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span>
                        {safeCurrentPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeCurrentPage >= totalPages || (!isClientMode && serverFetching)}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        title="Next page"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <div
        id={id}
        className={`tb-input-group ${
          variant === 'filter' ? 'tb-input-group--filter' : 'tb-input-group--field'
        } ${value ? 'has-value' : ''} ${error ? 'is-error' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
        role="button"
        tabIndex={disabled ? -1 : 0}
        title={tooltip}
        onClick={handleOpen}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleOpen();
          }
        }}
      >
        <div className="tb-input-content">
          <span className={`tb-display-text ${displayName ? '' : 'is-placeholder'}`}>
            {displayName || placeholder}
          </span>
          {clearable && value && !disabled && (
            <button
              type="button"
              className="tb-inline-clear"
              title="Clear tenant"
              aria-label="Clear tenant"
              onClick={(e) => {
                e.stopPropagation();
                setCachedSelection(null);
                onChange('', null);
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
        <button
          type="button"
          className={`tb-lookup-btn ${variant === 'filter' ? 'tb-lookup-btn--filter' : ''}`}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            handleOpen();
          }}
          title="Search Tenants"
          aria-label="Search Tenants"
        >
          <Search size={variant === 'filter' ? 14 : 15} />
        </button>
      </div>
      {modalNode}
    </>
  );
}

export default TenantBrowser;
