import { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Search, X, ListFilter, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ChargeType } from '../../store/api/billingApi';
import './ChargeTypeBrowser.css';

export interface ChargeTypeBrowserProps {
  chargeTypes: ChargeType[];
  value: string;
  onChange: (chargeTypeId: string) => void;
  variant?: 'line' | 'field' | 'filter';
  placeholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  error?: boolean;
  clearable?: boolean;
  modalTitle?: string;
  hintText?: string;
  className?: string;
}

function formatTaxPercent(ct: ChargeType): string | null {
  if (!ct.isTaxable) return null;
  const raw = Number(ct.taxRate);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const pct = Math.round(raw * 10000) / 100;
  return `${pct}%`;
}

export function ChargeTypeBrowser({
  chargeTypes,
  value,
  onChange,
  variant = 'line',
  placeholder = 'Select charge type…',
  emptyMessage = 'No charge types found',
  disabled = false,
  error = false,
  clearable = false,
  modalTitle = 'Browse Charge Types',
  className = '',
}: ChargeTypeBrowserProps) {
  const PAGE_SIZE = 20;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);

  const sortedChargeTypes = useMemo(() => {
    return [...chargeTypes].sort((a, b) =>
      (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }),
    );
  }, [chargeTypes]);

  const selected = useMemo(
    () => sortedChargeTypes.find((ct) => ct.id === value) ?? null,
    [sortedChargeTypes, value],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    sortedChargeTypes.forEach((ct) => {
      if (ct.category) set.add(ct.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sortedChargeTypes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedChargeTypes.filter((ct) => {
      if (categoryFilter && ct.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        (ct.code || '').toLowerCase().includes(q) ||
        (ct.name || '').toLowerCase().includes(q) ||
        (ct.category || '').toLowerCase().includes(q) ||
        (ct.glAccountCode || '').toLowerCase().includes(q)
      );
    });
  }, [sortedChargeTypes, search, categoryFilter]);

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safeCurrentPage = Math.min(page, totalPages);
  const startIdx = totalCount === 0 ? 0 : (safeCurrentPage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(safeCurrentPage * PAGE_SIZE, totalCount);
  const paginatedRows = useMemo(
    () => filtered.slice((safeCurrentPage - 1) * PAGE_SIZE, safeCurrentPage * PAGE_SIZE),
    [filtered, safeCurrentPage],
  );

  useEffect(() => {
    setPage(1);
  }, [search, categoryFilter]);

  const handleOpen = () => {
    if (disabled) return;
    setSearch('');
    setCategoryFilter('');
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

  const tooltip = selected ? selected.name : placeholder;

  const modalNode = open
    ? createPortal(
        <div
          className="ctb-overlay"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div
            className="ctb-modal"
            role="dialog"
            aria-modal="true"
            aria-label={modalTitle}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ctb-modal-header">
              <h3 className="ctb-modal-title">
                <ListFilter size={16} />
                {modalTitle}
              </h3>
              <button
                type="button"
                className="ctb-close-btn"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="ctb-modal-body">
              <div className="ctb-toolbar">
                <div className="ctb-search-box">
                  <Search size={14} />
                  <input
                    autoFocus
                    type="text"
                    placeholder="Search by code, name, or category…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <button
                      type="button"
                      className="ctb-search-clear"
                      onClick={() => setSearch('')}
                      title="Clear search"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {categories.length > 1 && (
                  <select
                    className="ctb-cat-select"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="">All Categories</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="ctb-list-wrap">
                <table className="ctb-table">
                  <thead>
                    <tr>
                      <th style={{ width: '20%' }}>Code</th>
                      <th>Charge Name</th>
                      <th style={{ width: '18%' }}>Category</th>
                      <th className="text-right" style={{ width: '14%' }}>
                        Tax %
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="ctb-empty">
                          {sortedChargeTypes.length === 0 ? emptyMessage : 'No charge types match your search'}
                        </td>
                      </tr>
                    ) : (
                      paginatedRows.map((ct) => {
                        const isSel = ct.id === value;
                        const taxLabel = formatTaxPercent(ct);
                        return (
                          <tr
                            key={ct.id}
                            className={`ctb-row ${isSel ? 'is-selected' : ''}`}
                            onClick={() => {
                              onChange(ct.id);
                              setOpen(false);
                            }}
                          >
                            <td>
                              <span className="ctb-code-pill">{ct.code}</span>
                            </td>
                            <td className="ctb-name-cell">
                              <span>{ct.name}</span>
                              {isSel && <Check size={14} className="ctb-check-icon" />}
                            </td>
                            <td>
                              <span className="ctb-cat-pill">{ct.category}</span>
                            </td>
                            <td className="text-right">
                              {taxLabel ? (
                                <span className="ctb-tax-pill">{taxLabel}</span>
                              ) : (
                                <span className="ctb-muted">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="ctb-modal-footer">
                <span className="ctb-count-hint">
                  {totalCount > 0 ? `${startIdx}–${endIdx} of ${totalCount}` : '0 of 0'}
                </span>

                <div className="ctb-footer-right">
                  {totalPages > 1 && (
                    <div className="ctb-page-btns">
                      <button
                        type="button"
                        disabled={safeCurrentPage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        title="Previous page"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span>
                        Page {safeCurrentPage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeCurrentPage >= totalPages}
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

  if (variant === 'field') {
    return (
      <>
        <div
          className={`ctb-input-group ctb-input-group--field ${error ? 'is-error' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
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
          <div className="ctb-input-content">
            {selected ? (
              <div className="ctb-field-selected">
                <span className="ctb-field-name">{selected.name}</span>
              </div>
            ) : (
              <span className="ctb-placeholder">{placeholder}</span>
            )}
            {clearable && selected && !disabled && (
              <button
                type="button"
                className="ctb-inline-clear"
                title="Clear"
                aria-label="Clear Charge Type"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="ctb-lookup-btn"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              handleOpen();
            }}
            title="Search Charge Types"
            aria-label="Search Charge Types"
          >
            <Search size={15} />
          </button>
        </div>
        {modalNode}
      </>
    );
  }

  if (variant === 'filter') {
    return (
      <>
        <div
          className={`ctb-input-group ctb-input-group--filter ${selected ? 'has-value' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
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
          <div className="ctb-input-content">
            <span className={`ctb-filter-text ${selected ? '' : 'is-placeholder'}`}>
              {selected ? selected.name : placeholder}
            </span>
            {clearable && selected && !disabled && (
              <button
                type="button"
                className="ctb-inline-clear"
                title="Clear charge type filter"
                aria-label="Clear charge type filter"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="ctb-lookup-btn ctb-lookup-btn--filter"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              handleOpen();
            }}
            title="Search Charge Types"
            aria-label="Search Charge Types"
          >
            <Search size={14} />
          </button>
        </div>
        {modalNode}
      </>
    );
  }

  // Default: variant === 'line' (compact table cell with attached GL-style search button)
  return (
    <>
      <div
        className={`ctb-input-group ctb-input-group--line ${error ? 'is-error' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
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
        <div className="ctb-input-content ctb-input-content--line">
          <span className={`ctb-line-text ${selected ? '' : 'is-placeholder'}`}>
            {selected ? selected.name : placeholder}
          </span>
          {clearable && selected && !disabled && (
            <button
              type="button"
              className="ctb-inline-clear"
              title="Clear charge type"
              aria-label="Clear charge type"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="ctb-lookup-btn ctb-lookup-btn--line"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            handleOpen();
          }}
          title="Search Charge Types"
          aria-label="Search Charge Types"
        >
          <Search size={13} />
        </button>
      </div>
      {modalNode}
    </>
  );
}

export default ChargeTypeBrowser;
