import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetCurrencyRatesQuery, useGetCurrencyRateHistoryQuery,
  useCreateCurrencyRateMutation, useUpdateCurrencyRateMutation, useDeleteCurrencyRateMutation,
  type CurrencyRate, type CurrencyRateHistory,
} from '../../../store/api/billingApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';

import { Coins, X, Trash2, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAlertDialog, useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import { ISO_CURRENCY_LIST } from '../../../constants/currencies';
import './BillingPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const formatRate = (rate: string) => {
  const n = Number(rate);
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
};

const formatChangedBy = (h: CurrencyRateHistory) => {
  if (!h.changedByUser) return 'System';
  const first = h.changedByUser.profile?.firstName?.trim() || '';
  const last = h.changedByUser.profile?.lastName?.trim() || '';
  const fullName = `${first} ${last}`.trim();
  return fullName || h.changedByUser.email || 'System';
};

const formatDateTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const renderActionBadge = (action: string) => {
  const act = (action || '').toLowerCase();
  const config =
    act === 'create'
      ? { label: 'Created', bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981', border: 'rgba(16, 185, 129, 0.3)' }
      : act === 'delete'
        ? { label: 'Deleted', bg: 'rgba(239, 68, 68, 0.14)', color: '#ef4444', border: 'rgba(239, 68, 68, 0.3)' }
        : { label: 'Updated', bg: 'rgba(59, 130, 246, 0.14)', color: '#3b82f6', border: 'rgba(59, 130, 246, 0.3)' };
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        background: config.bg,
        color: config.color,
        border: `1px solid ${config.border}`,
      }}
    >
      {config.label}
    </span>
  );
};

// 'multiply' — baseAmount = amount * rate (rate quoted as base-per-1-currency).
// 'divide'   — baseAmount = amount / rate (rate quoted as currency-per-1-base).
const computeForward = (rate: number, operator: string) => (!rate ? 0 : operator === 'divide' ? 1 / rate : rate);
const computeInverse = (rate: number, operator: string) => (!rate ? 0 : operator === 'divide' ? rate : 1 / rate);

const emptyForm = {
  currency: '',
  description: '',
  symbol: '',
  isBaseCurrency: false,
  operator: 'divide' as 'multiply' | 'divide',
  rate: '',
  effectiveDate: formatLocalIsoDate(),
  remarks: '',
};

type RateColKey = 'code' | 'description' | 'symbol' | 'operator' | 'rate';
const RATE_COLUMNS: TableColumnDef[] = [
  { key: 'code', label: 'Code', required: true },
  { key: 'description', label: 'Description' },
  { key: 'symbol', label: 'Symbol' },
  { key: 'operator', label: 'Operator' },
  { key: 'rate', label: 'Rate' },
];

type HistoryColKey = 'changedAt' | 'code' | 'baseCurrency' | 'operator' | 'action' | 'oldRate' | 'newRate' | 'changedBy';
const HISTORY_COLUMNS: TableColumnDef[] = [
  { key: 'changedAt', label: 'Date & Time', required: true },
  { key: 'code', label: 'Code' },
  { key: 'baseCurrency', label: 'Base Currency' },
  { key: 'operator', label: 'Operator' },
  { key: 'action', label: 'Action' },
  { key: 'oldRate', label: 'Old Rate' },
  { key: 'newRate', label: 'New Rate' },
  { key: 'changedBy', label: 'Changed By' },
];

export default function CurrencyRatesPage() {
  const navigate = useNavigate();
  const activePropertyId = useSelectedPropertyId();
  const rateTableSettings = useTableSettings('currencyRates.list', RATE_COLUMNS);
  const historyTableSettings = useTableSettings('currencyRates.history', HISTORY_COLUMNS);
  const visibleRateCols = rateTableSettings.visibleKeys as RateColKey[];
  const visibleHistoryCols = historyTableSettings.visibleKeys as HistoryColKey[];
  // /properties/my-scope is permission-free — see useSelectedPropertyId.ts — and carries
  // each property's own currency, which Code/Base Currency below bind to.
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const activeProperty = scopeData?.data.find((p) => p.id === activePropertyId);
  const propertyCurrency = activeProperty?.currency || '';

  const { data: ratesData, isFetching } = useGetCurrencyRatesQuery(activePropertyId ? { propertyId: activePropertyId } : skipToken);
  const { data: historyData, isFetching: isFetchingHistory } = useGetCurrencyRateHistoryQuery(
    activePropertyId ? { propertyId: activePropertyId } : skipToken,
  );
  const [createCurrencyRate, { isLoading: creating }] = useCreateCurrencyRateMutation();
  const [updateCurrencyRate, { isLoading: updating }] = useUpdateCurrencyRateMutation();
  const [deleteCurrencyRate] = useDeleteCurrencyRateMutation();
  const alertDialog = useAlertDialog();
  const confirmDialog = useConfirm();

  const rates = ratesData?.data || [];
  const historyList = historyData?.data || [];

  // The base currency isn't chosen per row — it's whichever currency was most recently
  // flagged "Base Currency" (mirrors the server's own derivation in currencyRates.service.ts).
  const globalBaseCurrency = useMemo(() => {
    const baseRows = rates.filter((r) => r.isBaseCurrency).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
    return baseRows[0]?.currency || '';
  }, [rates]);

  // ── Search & Sort ─────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [ratesSort, setRatesSort] = useState<SortState<'code' | 'rate'> | null>(null);

  const handleToggleRatesSort = (field: 'code' | 'rate') => {
    setRatesSort((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  const filteredRates = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const list = rates.filter((r) => {
      if (!q) return true;
      return r.currency.toLowerCase().includes(q) || r.baseCurrency.toLowerCase().includes(q) || (r.remarks || '').toLowerCase().includes(q);
    });
    if (ratesSort) {
      const mult = ratesSort.order === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => {
        if (ratesSort.field === 'code') {
          const cmp = a.currency.localeCompare(b.currency, undefined, { sensitivity: 'base' }) * mult;
          return cmp !== 0 ? cmp : b.effectiveDate.localeCompare(a.effectiveDate);
        }
        const diff = (Number(a.rate) - Number(b.rate)) * mult;
        return diff !== 0 ? diff : a.currency.localeCompare(b.currency, undefined, { sensitivity: 'base' });
      });
    }
    // Base currency always pinned to top, then alphabetical, then newest-first within each code.
    return [...list].sort(
      (a, b) => (b.isBaseCurrency ? 1 : 0) - (a.isBaseCurrency ? 1 : 0) || a.currency.localeCompare(b.currency) || b.effectiveDate.localeCompare(a.effectiveDate),
    );
  }, [rates, searchQuery, ratesSort]);

  // ── Pagination ──────────────────────────────────────
  const pageSize = 25;
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [searchQuery, pageSize, activePropertyId]);
  const totalPages = Math.max(1, Math.ceil(filteredRates.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedRates = filteredRates.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // ── History Search, Filter, Sort & Pagination ───────
  const [historySearch, setHistorySearch] = useState('');
  const [historyCurrencyFilter, setHistoryCurrencyFilter] = useState('');
  const [historyActionFilter, setHistoryActionFilter] = useState('');
  const [historySort, setHistorySort] = useState<SortState<'changedAt' | 'newRate'> | null>(null);
  const historyPageSize = 25;
  const [historyPage, setHistoryPage] = useState(1);

  const handleToggleHistorySort = (field: 'changedAt' | 'newRate') => {
    setHistorySort((prev) => cycleSortState(prev, field));
    setHistoryPage(1);
  };

  const historyCurrencies = useMemo(() => {
    const set = new Set<string>();
    historyList.forEach((h) => { if (h.currency) set.add(h.currency); });
    return Array.from(set).sort();
  }, [historyList]);

  const historyFilterFields = useMemo<FilterFieldDef[]>(() => [
    ...(historyCurrencies.length > 0
      ? [{
          key: 'currency',
          label: 'Currency',
          options: historyCurrencies.map((c) => ({ value: c, label: c })),
        }]
      : []),
    {
      key: 'action',
      label: 'Action',
      options: [
        { value: 'create', label: 'Created' },
        { value: 'update', label: 'Updated' },
        { value: 'delete', label: 'Deleted' },
      ],
    },
  ], [historyCurrencies]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.toLowerCase().trim();
    const list = historyList.filter((h) => {
      if (historyCurrencyFilter && h.currency !== historyCurrencyFilter) return false;
      if (historyActionFilter && h.action.toLowerCase() !== historyActionFilter) return false;
      if (!q) return true;
      const userStr = formatChangedBy(h).toLowerCase();
      return (
        h.currency.toLowerCase().includes(q) ||
        h.baseCurrency.toLowerCase().includes(q) ||
        userStr.includes(q) ||
        (h.oldRate || '').toLowerCase().includes(q) ||
        (h.newRate || '').toLowerCase().includes(q) ||
        (h.remarks || '').toLowerCase().includes(q)
      );
    });
    if (!historySort) return list;
    const mult = historySort.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (historySort.field === 'changedAt') {
        return (new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime()) * mult;
      }
      const aRate = a.newRate != null && a.newRate !== '' ? Number(a.newRate) : null;
      const bRate = b.newRate != null && b.newRate !== '' ? Number(b.newRate) : null;
      if (aRate == null && bRate == null) return 0;
      if (aRate == null) return 1;
      if (bRate == null) return -1;
      const diff = (aRate - bRate) * mult;
      return diff !== 0 ? diff : new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime();
    });
  }, [historyList, historySearch, historyCurrencyFilter, historyActionFilter, historySort]);

  useEffect(() => { setHistoryPage(1); }, [historySearch, historyCurrencyFilter, historyActionFilter, historyPageSize, activePropertyId]);
  const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
  const currentHistoryPage = Math.min(historyPage, totalHistoryPages);
  const paginatedHistory = filteredHistory.slice(
    (currentHistoryPage - 1) * historyPageSize,
    currentHistoryPage * historyPageSize,
  );

  // ── List / Form / History toolbar ───────────────────
  const [viewMode, setViewMode] = useState<'list' | 'form' | 'history'>('list');
  const [showIsoModal, setShowIsoModal] = useState(false);
  const [isoSearch, setIsoSearch] = useState('');
  const [editing, setEditing] = useState<CurrencyRate | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  // No rows yet for this property means no base currency is set — the row about to be
  // created must be it, so Code/Base Currency below bind to and lock onto the property's
  // own currency instead of offering a free choice.
  const mustBeBaseCurrency = !editing && rates.length === 0;

  const currencyError = hasAttemptedSubmit && !form.currency.trim() ? 'Currency code is required' : '';
  const rateError = hasAttemptedSubmit && (!String(form.rate).trim() || !(Number(form.rate) > 0)) ? 'Valid rate is required' : '';

  const openCreate = () => {
    setEditing(null);
    setHasAttemptedSubmit(false);
    setForm(propertyCurrency && rates.length === 0
      ? { ...emptyForm, currency: propertyCurrency, isBaseCurrency: true, rate: '1' }
      : emptyForm);
    setViewMode('form');
  };
  const openEdit = (r: CurrencyRate) => {
    setEditing(r);
    setHasAttemptedSubmit(false);
    setForm({
      currency: r.currency,
      description: r.description || '',
      symbol: r.symbol || '',
      isBaseCurrency: r.isBaseCurrency,
      operator: r.operator,
      rate: r.rate,
      effectiveDate: r.effectiveDate.slice(0, 10),
      remarks: r.remarks || '',
    });
    setViewMode('form');
  };
  const backToList = () => { setViewMode('list'); setEditing(null); setHasAttemptedSubmit(false); setForm(emptyForm); };
  const openHistory = () => { setViewMode('history'); setEditing(null); setHasAttemptedSubmit(false); setForm(emptyForm); };

  // Switching the sidebar's Active Property changes which property's rates this page shows —
  // an open create/edit form would otherwise keep referencing the property it was opened for.
  useEffect(() => { backToList(); }, [activePropertyId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);

    if (!form.currency.trim() || !String(form.rate).trim() || !(Number(form.rate) > 0)) {
      return;
    }

    // Nothing is base yet — the first currency created must be marked Base Currency,
    // otherwise the property would end up with no base at all. Unreachable in practice
    // since mustBeBaseCurrency already forces the checkbox on — kept as a safety net.
    if (rates.length === 0 && !form.isBaseCurrency) {
      alertDialog('No Base Currency is set up yet. Check "Base Currency" for this entry before saving.');
      return;
    }

    const payload = {
      propertyId: activePropertyId,
      currency: form.currency,
      description: form.description.trim(),
      symbol: form.symbol.trim(),
      isBaseCurrency: form.isBaseCurrency,
      operator: form.operator,
      rate: Number(form.rate),
      effectiveDate: form.effectiveDate,
      remarks: form.remarks.trim(),
    };
    try {
      if (editing) {
        await updateCurrencyRate({ id: editing.id, data: payload }).unwrap();
      } else {
        await createCurrencyRate(payload).unwrap();
      }
      backToList();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || _errObj.data?.message || `Failed to ${editing ? 'update' : 'create'} currency rate`);
    }
  };

  const handleDelete = async (r: CurrencyRate) => {
    if (!(await confirmDialog(`Delete the ${r.currency}/${r.baseCurrency} rate for ${new Date(r.effectiveDate).toLocaleDateString()}?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteCurrencyRate(r.id).unwrap();
      if (editing?.id === r.id) backToList();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      const msg = _eObj.data?.errors?.[0]?.message || 'Failed to delete currency rate';
      alertDialog(msg);
    }
  };

  // ── Live conversion preview for the form ─────────────
  const formRateNum = Number(form.rate);
  const forwardValue = computeForward(formRateNum, form.operator);
  const inverseValue = computeInverse(formRateNum, form.operator);
  // While "Base Currency" is checked, this row is about to become the base, so the
  // preview should reflect the in-progress selection rather than the still-saved one.
  const displayBaseCurrency = form.isBaseCurrency ? (form.currency || '—') : globalBaseCurrency;

  // Only one currency can be the base at a time — lock the checkbox once another is set.
  const existingBaseCurrency = rates.find((r) => r.isBaseCurrency && r.id !== editing?.id);
  const baseCurrencyLocked = !form.isBaseCurrency && !!existingBaseCurrency;

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            className="page-icon-lg"
            style={{
              width: 46,
              height: 46,
              borderRadius: 12,
              background: 'rgba(16, 185, 129, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent)',
              flexShrink: 0,
            }}
          >
            <Coins size={22} />
          </div>
          <div style={{ flex: 1 }}>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>
              Currency Setup
            </h1>
            {viewMode !== 'form' && (
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {viewMode === 'history'
                  ? (isFetchingHistory && historyList.length === 0 ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} /> : `${filteredHistory.length} total`)
                  : (isFetching && rates.length === 0 ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} /> : `${filteredRates.length} total`)}
              </p>
            )}
          </div>
          <div className="page-actions pms-action-bar">
            {viewMode === 'form' ? (
              <>
                <button type="submit" form="currency-rate-form" className="pms-act-btn pms-act-btn--primary" disabled={creating || updating}>
                  {creating || updating ? 'Saving…' : 'Save'}
                </button>
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={backToList}>
                  Close
                </button>
              </>
            ) : (
              <>
                <PermissionGuard permission="currency-rate.create">
                  <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
                    New
                  </button>
                </PermissionGuard>
                <TableSettingsButton settings={viewMode === 'history' ? historyTableSettings : rateTableSettings} />
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Tabs (User Management Style) */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${viewMode !== 'history' ? 'active' : ''}`}
          onClick={backToList}
        >
          Currencies
        </button>
        <button
          type="button"
          className={`tab ${viewMode === 'history' ? 'active' : ''}`}
          onClick={openHistory}
        >
          History
        </button>
      </div>

      {viewMode === 'list' ? (
        <>
          {/* Search */}
          <div className="meter-search-bar">
            <SearchInput
              value={searchQuery}
              onChange={setSearchQuery}
            />
          </div>

          {/* Currency Rates Table */}
          <div className="billing-table-wrap">
            <TableScrollWrapper>
              <table className="billing-table">
              <thead>
                <tr>
                  {visibleRateCols.map((col) => {
                    if (col === 'code') {
                      return (
                        <th key={col} aria-sort={getAriaSort(ratesSort?.field === 'code' ? ratesSort.order : null)}>
                          <SortHeaderButton
                            label="Code"
                            order={ratesSort?.field === 'code' ? ratesSort.order : null}
                            onClick={() => handleToggleRatesSort('code')}
                          />
                        </th>
                      );
                    }
                    if (col === 'description') return <th key={col}>Description</th>;
                    if (col === 'symbol') return <th key={col}>Symbol</th>;
                    if (col === 'operator') return <th key={col}>Operator</th>;
                    return (
                      <th key={col} aria-sort={getAriaSort(ratesSort?.field === 'rate' ? ratesSort.order : null)}>
                        <SortHeaderButton
                          label="Rate"
                          order={ratesSort?.field === 'rate' ? ratesSort.order : null}
                          onClick={() => handleToggleRatesSort('rate')}
                          kind="number"
                        />
                      </th>
                    );
                  })}
                  <th style={{ width: 60, textAlign: 'center' }}></th>
                </tr>
              </thead>
              <tbody>
                {isFetching && rates.length === 0 ? (
                  <TableSkeletonRows columns={visibleRateCols.length + 1} />
                ) : rates.length === 0 ? (
                  <tr><td colSpan={visibleRateCols.length + 1} className="billing-empty">No currency rates set up yet</td></tr>
                ) : filteredRates.length === 0 ? (
                  <tr><td colSpan={visibleRateCols.length + 1} className="billing-empty">No currency rates match your filters</td></tr>
                ) : paginatedRates.map((r) => (
                  <tr key={r.id}>
                    {visibleRateCols.map((col) => {
                      if (col === 'code') {
                        return (
                          <td key={col}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span
                                className="user-name-link"
                                onClick={() => openEdit(r)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    openEdit(r);
                                  }
                                }}
                              >
                                {r.currency}
                              </span>
                              {r.isBaseCurrency && <span className="cr-base-badge">Base</span>}
                            </div>
                          </td>
                        );
                      }
                      if (col === 'description') {
                        return <td key={col} style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{r.description || '—'}</td>;
                      }
                      if (col === 'symbol') {
                        return (
                          <td key={col}>
                            {r.symbol
                              ? <span className="cr-symbol-chip">{r.symbol}</span>
                              : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                          </td>
                        );
                      }
                      if (col === 'operator') {
                        return <td key={col} style={{ color: 'var(--text-muted)', fontSize: 12 }}>{r.operator === 'divide' ? '/' : '*'}</td>;
                      }
                      return <td key={col}><span className="cell-mono">{formatRate(r.rate)}</span></td>;
                    })}
                    <td className="text-center">
                      <PermissionGuard permission="currency-rate.delete">
                        <button
                          type="button"
                          className="btn-icon"
                          title="Delete"
                          onClick={(e) => { e.stopPropagation(); handleDelete(r); }}
                          style={{ color: 'var(--text-muted)' }}
                          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
                          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </PermissionGuard>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableScrollWrapper>

            {filteredRates.length > 25 && (
              <div className="positions-pagination billing-pagination">
                <div className="pagination-left">
                  <span className="page-info">{(currentPage - 1) * 25 + 1}–{Math.min(currentPage * 25, filteredRates.length)} of {filteredRates.length}</span>
                </div>

                <div className="page-btns">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setPage((p) => p - 1)}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="page-num-display">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    title="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : viewMode === 'history' ? (
        <>
          {/* History Search & Filter Bar */}
          <div className="meter-search-bar" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <SearchInput
              value={historySearch}
              onChange={setHistorySearch}
            />
            <AddFilterBar
              fields={historyFilterFields}
              values={{
                currency: historyCurrencyFilter,
                action: historyActionFilter,
              }}
              onChange={(key, value) => {
                if (key === 'currency') setHistoryCurrencyFilter(value);
                else if (key === 'action') setHistoryActionFilter(value);
              }}
              onClearAll={() => {
                setHistoryCurrencyFilter('');
                setHistoryActionFilter('');
              }}
            />
          </div>

          {/* Property-wide Currency Update History Table */}
          <div className="billing-table-wrap">
            <TableScrollWrapper>
              <table className="billing-table">
                <thead>
                  <tr>
                    {visibleHistoryCols.map((col) => {
                      if (col === 'changedAt') {
                        return (
                          <th key={col} aria-sort={getAriaSort(historySort?.field === 'changedAt' ? historySort.order : null)}>
                            <SortHeaderButton
                              label="Date & Time"
                              order={historySort?.field === 'changedAt' ? historySort.order : null}
                              onClick={() => handleToggleHistorySort('changedAt')}
                              kind="date"
                            />
                          </th>
                        );
                      }
                      if (col === 'code') return <th key={col}>Code</th>;
                      if (col === 'baseCurrency') return <th key={col}>Base Currency</th>;
                      if (col === 'operator') return <th key={col}>Operator</th>;
                      if (col === 'action') return <th key={col}>Action</th>;
                      if (col === 'oldRate') return <th key={col} className="text-right">Old Rate</th>;
                      if (col === 'newRate') {
                        return (
                          <th
                            key={col}
                            className="text-right"
                            aria-sort={getAriaSort(historySort?.field === 'newRate' ? historySort.order : null)}
                          >
                            <SortHeaderButton
                              label="New Rate"
                              order={historySort?.field === 'newRate' ? historySort.order : null}
                              onClick={() => handleToggleHistorySort('newRate')}
                              kind="number"
                              align="right"
                            />
                          </th>
                        );
                      }
                      return <th key={col}>Changed By</th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {isFetchingHistory && historyList.length === 0 ? (
                    <TableSkeletonRows columns={visibleHistoryCols.length} />
                  ) : historyList.length === 0 ? (
                    <tr><td colSpan={visibleHistoryCols.length} className="billing-empty">No currency update history yet</td></tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr><td colSpan={visibleHistoryCols.length} className="billing-empty">No history records match your filters</td></tr>
                  ) : paginatedHistory.map((h) => (
                    <tr key={h.id}>
                      {visibleHistoryCols.map((col) => {
                        if (col === 'changedAt') {
                          return (
                            <td key={col} style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontSize: 12.5 }}>
                              {formatDateTime(h.changedAt)}
                            </td>
                          );
                        }
                        if (col === 'code') return <td key={col}><span className="cell-primary">{h.currency}</span></td>;
                        if (col === 'baseCurrency') return <td key={col} style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{h.baseCurrency}</td>;
                        if (col === 'operator') return <td key={col} style={{ color: 'var(--text-muted)', fontSize: 12 }}>{h.operator === 'divide' ? '/' : '*'}</td>;
                        if (col === 'action') return <td key={col}>{renderActionBadge(h.action)}</td>;
                        if (col === 'oldRate') {
                          return (
                            <td key={col} className="text-right">
                              {h.oldRate != null ? <span className="cell-mono">{formatRate(h.oldRate)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                            </td>
                          );
                        }
                        if (col === 'newRate') {
                          return (
                            <td key={col} className="text-right">
                              {h.newRate != null ? <span className="cell-mono">{formatRate(h.newRate)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                            </td>
                          );
                        }
                        return <td key={col} style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{formatChangedBy(h)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScrollWrapper>

            {filteredHistory.length > 25 && (
              <div className="positions-pagination billing-pagination">
                <div className="pagination-left">
                  <span className="page-info">{(currentHistoryPage - 1) * 25 + 1}–{Math.min(currentHistoryPage * 25, filteredHistory.length)} of {filteredHistory.length}</span>
                </div>

                <div className="page-btns">
                  <button
                    disabled={currentHistoryPage === 1}
                    onClick={() => setHistoryPage((p) => p - 1)}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="page-num-display">
                    Page {currentHistoryPage} of {totalHistoryPages}
                  </span>
                  <button
                    disabled={currentHistoryPage >= totalHistoryPages}
                    onClick={() => setHistoryPage((p) => p + 1)}
                    title="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Detail Form — Standard Outer Frame + Elevated Inner Card */
        <section className="ud-body cr-detail-frame">
          <form id="currency-rate-form" onSubmit={handleSubmit} noValidate>
            <div className="cr-detail-form-card">
              <div className="cr-detail-card-head">
                <h3>{editing ? `Edit Currency — ${editing.currency}` : 'New Currency'}</h3>
                {form.isBaseCurrency && <span className="cr-base-badge">Base</span>}
              </div>
              <div className="inv-form-grid" style={{ gridTemplateColumns: 'repeat(1, 1fr)' }}>
                <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                  <div className="inv-field" style={{ flex: 1 }}>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>Code <span className="req">*</span></span>
                      {!editing && !mustBeBaseCurrency && (
                        <button
                          type="button"
                          className="cr-iso-link"
                          onClick={() => { setIsoSearch(''); setShowIsoModal(true); }}
                        >
                          ISO ↗
                        </button>
                      )}
                    </label>
                    <input
                      className={currencyError ? 'input-error' : ''}
                      placeholder="Select via ISO →"
                      value={form.currency}
                      disabled
                      style={{ cursor: 'not-allowed', opacity: form.currency ? 1 : (currencyError ? 1 : 0.6) }}
                      readOnly
                    />
                    {currencyError && <span className="field-error-text">{currencyError}</span>}
                  </div>
                  <label
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6, paddingTop: 28, whiteSpace: 'nowrap',
                      opacity: (baseCurrencyLocked || editing || mustBeBaseCurrency) ? 0.5 : 1,
                    }}
                  >
                    <input type="checkbox" checked={form.isBaseCurrency} disabled={baseCurrencyLocked || !!editing || mustBeBaseCurrency}
                      style={{ cursor: (baseCurrencyLocked || editing || mustBeBaseCurrency) ? 'not-allowed' : 'pointer' }}
                      onChange={(e) => setForm({ ...form, isBaseCurrency: e.target.checked, rate: e.target.checked && !form.rate ? '1' : form.rate })} />
                    Base Currency
                  </label>
                </div>

                <div className="inv-field">
                  <label>Description</label>
                  <input placeholder="e.g. US Dollar" value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>

                <div style={{ display: 'flex', gap: 12 }}>
                  <div className="inv-field" style={{ flex: 1 }}>
                    <label>Operator</label>
                    <select value={form.operator} disabled={!!editing}
                      style={editing ? { cursor: 'not-allowed', opacity: 0.6 } : undefined}
                      onChange={(e) => setForm({ ...form, operator: e.target.value as 'multiply' | 'divide' })}>
                      <option value="multiply">*</option>
                      <option value="divide">/</option>
                    </select>
                  </div>
                  <div className="inv-field" style={{ flex: 1 }}>
                    <label>Symbol</label>
                    <input placeholder="e.g. $" value={form.symbol}
                      onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
                  </div>
                </div>

                <div className="inv-field">
                  <label>Rate <span className="req">*</span></label>
                  <input
                    className={rateError ? 'input-error' : ''}
                    type="number"
                    min="0"
                    step="0.000001"
                    placeholder="e.g. 2100.00"
                    value={form.rate}
                    onChange={(e) => setForm({ ...form, rate: e.target.value })}
                  />
                  {rateError && <span className="field-error-text">{rateError}</span>}
                </div>

                <div className="cr-conversion-preview">
                  {form.operator === 'divide' ? (
                    <div className="cr-conversion-row">
                      <span className="cr-conversion-label">1.00 {displayBaseCurrency || '—'} <span className="cr-conversion-base-tag">base</span></span>
                      <span className="cr-conversion-eq">=</span>
                      <span className="cr-conversion-value">
                        {formRateNum > 0
                          ? <>{inverseValue.toLocaleString(undefined, { maximumFractionDigits: 6 })} <strong>{form.currency || '—'}</strong></>
                          : <span className="cr-conversion-empty">—</span>}
                      </span>
                    </div>
                  ) : (
                    <div className="cr-conversion-row">
                      <span className="cr-conversion-label">1.00 {form.currency || '—'}</span>
                      <span className="cr-conversion-eq">=</span>
                      <span className="cr-conversion-value">
                        {formRateNum > 0
                          ? <>{forwardValue.toLocaleString(undefined, { maximumFractionDigits: 6 })} <strong>{displayBaseCurrency}</strong></>
                          : <span className="cr-conversion-empty">—</span>}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* ISO Currency Picker Modal */}
      {showIsoModal && (
        <div className="cr-iso-overlay">
          <div className="cr-iso-modal" onClick={(e) => e.stopPropagation()}>

            {/* Header */}
            <div className="cr-iso-header">
              <span className="cr-iso-title">ISO Currency Reference</span>
              <button type="button" className="cr-iso-close" onClick={() => setShowIsoModal(false)}>
                <X size={16} />
              </button>
            </div>

            {/* Search */}
            <div className="cr-iso-search-wrap">
              <Search size={14} className="cr-iso-search-icon" />
              <input
                autoFocus
                type="text"
                className="cr-iso-search"
                placeholder="Search country, currency or ISO code…"
                value={isoSearch}
                onChange={(e) => setIsoSearch(e.target.value)}
              />
              {isoSearch && (
                <button type="button" className="cr-iso-search-clear" onClick={() => setIsoSearch('')}>
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Table */}
            <div className="cr-iso-table-wrap">
              <table className="cr-iso-table">
                <thead>
                  <tr>
                    <th>Country / Region</th>
                    <th>Currency</th>
                    <th>ISO Code</th>
                    <th>Symbol</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const q = isoSearch.toLowerCase();
                    const filtered = ISO_CURRENCY_LIST.filter((c) =>
                      !q || c.country.toLowerCase().includes(q) ||
                      c.name.toLowerCase().includes(q) ||
                      c.code.toLowerCase().includes(q)
                    );
                    if (filtered.length === 0) return (
                      <tr><td colSpan={4} className="cr-iso-empty">No currencies match "{isoSearch}"</td></tr>
                    );
                    return filtered.map((c) => (
                      <tr
                        key={c.code}
                        className={`cr-iso-row ${form.currency === c.code ? 'cr-iso-row--selected' : ''}`}
                        onClick={() => {
                          setForm({
                            ...form,
                            currency: c.code,
                            description: c.name,
                            symbol: c.symbol,
                          });
                          setShowIsoModal(false);
                        }}
                      >
                        <td className="cr-iso-cell-country">{c.country}</td>
                        <td className="cr-iso-cell-name">{c.name}</td>
                        <td><span className="cr-iso-code-badge">{c.code}</span></td>
                        <td className="cr-iso-cell-symbol">{c.symbol}</td>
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
