import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  useLazyGetTenantStatementQuery,
  useLazyGetTenantStatementPdfQuery,
} from '../../../store/api/arApi';
import TenantComboBox from '../../../components/TenantComboBox';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { FileText } from 'lucide-react';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import './ARPage.css';

const formatCurrency = (amount: string | number, _currency?: string) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatLocalDate = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export default function TenantStatementPage() {
  const navigate = useNavigate();
  const today = new Date();
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

  const propertyId = useSelectedPropertyFilter();
  const [tenantId, setTenantId] = useState('');
  const [tenantLabel, setTenantLabel] = useState('');
  const [from, setFrom] = useState(formatLocalDate(firstOfMonth));
  const [to, setTo] = useState(formatLocalDate(today));
  const [hasAttemptedGenerate, setHasAttemptedGenerate] = useState(false);

  const [fetchStatement, { data, isFetching }] = useLazyGetTenantStatementQuery();
  const [fetchStatementPdf] = useLazyGetTenantStatementPdfQuery();
  const statement = data?.data;

  const handleGenerate = () => {
    setHasAttemptedGenerate(true);
    if (!tenantId || !from || !to) return;
    fetchStatement({ tenantId, from, to });
  };

  const handleDownloadPdf = async () => {
    if (!tenantId || !from || !to) return;
    const printWin = window.open('', '_blank');
    if (!printWin) {
      toast.error('Please allow popups to open the statement PDF');
      return;
    }
    try {
      const html = await fetchStatementPdf({ tenantId, from, to }).unwrap();
      printWin.document.open();
      printWin.document.write(html);
      printWin.document.close();
    } catch {
      printWin.close();
      toast.error('Failed to load tenant statement');
    }
  };

  const typeLabel = (type: string) => {
    switch (type) {
      case 'invoice': return 'Invoice';
      case 'credit_note': return 'Credit Note';
      case 'receipt': return 'Payment';
      default: return type;
    }
  };

  return (
    <div className="ar-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <FileText size={22} />
          </div>
          <div>
            <h1>Tenant Statement</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          {statement && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--accent-soft"
              onClick={handleDownloadPdf}
              disabled={!tenantId}
            >
              Download PDF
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

      <section className="ar-frame">

      {/* Filters */}
      <div className="ar-filters" style={{ marginBottom: 24, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 260 }}>
          <TenantComboBox
            id="statement-tenant"
            value={tenantId}
            selectedLabel={tenantLabel}
            propertyId={propertyId || undefined}
            invalid={hasAttemptedGenerate && !tenantId}
            onChange={(id, label) => { setTenantId(id); setTenantLabel(label); }}
          />
          {hasAttemptedGenerate && !tenantId && (
            <span className="ar-error-text">Tenant is required</span>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <input
            type="date"
            className={`filter-date${hasAttemptedGenerate && !from ? ' ar-input-error' : ''}`}
            value={from}
            onChange={e => setFrom(e.target.value)}
            style={{
              padding: '9px 14px', background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10,
              color: 'var(--text-primary)', fontSize: 13,
            }}
          />
          {hasAttemptedGenerate && !from && (
            <span className="ar-error-text">From date is required</span>
          )}
        </div>
        <span style={{ color: 'var(--text-tertiary)', fontSize: 13, marginTop: 10 }}>to</span>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <input
            type="date"
            className={`filter-date${hasAttemptedGenerate && !to ? ' ar-input-error' : ''}`}
            value={to}
            onChange={e => setTo(e.target.value)}
            style={{
              padding: '9px 14px', background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10,
              color: 'var(--text-primary)', fontSize: 13,
            }}
          />
          {hasAttemptedGenerate && !to && (
            <span className="ar-error-text">To date is required</span>
          )}
        </div>
        <button
          type="button"
          className="pms-act-btn pms-act-btn--primary"
          onClick={handleGenerate}
          disabled={isFetching}
        >
          {isFetching ? 'Loading…' : 'Generate'}
        </button>
      </div>

      {/* Statement Content */}
      {statement && (
        <>
          {/* Statement Header */}
          <div className="statement-header">
            <div>
              <div className="sh-tenant">{statement.tenant.displayName}</div>
              <div className="sh-period">
                Statement Period: {new Date(statement.period.from).toLocaleDateString()} — {new Date(statement.period.to).toLocaleDateString()}
              </div>
            </div>
            <div className="statement-balances">
              <div className="sb-item">
                <div className="sb-label">Opening Balance</div>
                <div className="sb-value">{formatCurrency(statement.openingBalance)}</div>
              </div>
              <div className="sb-item">
                <div className="sb-label">Closing Balance</div>
                <div className="sb-value" style={{
                  color: statement.closingBalance > 0 ? '#f87171' : statement.closingBalance < 0 ? '#34d399' : undefined,
                }}>
                  {formatCurrency(statement.closingBalance)}
                </div>
              </div>
            </div>
          </div>

          {/* Transactions Table */}
          <div className="ar-table-wrap">
            <TableScrollWrapper>
              <table className="ar-table statement-table">
                <thead>
                  <tr>
                    <th style={{ width: 100 }}>Date</th>
                    <th style={{ width: 100 }}>Type</th>
                    <th style={{ width: 140 }}>Reference</th>
                    <th>Description</th>
                    <th className="text-right" style={{ width: 110 }}>Debit</th>
                    <th className="text-right" style={{ width: 110 }}>Credit</th>
                    <th className="text-right" style={{ width: 120 }}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Opening balance row */}
                  <tr style={{ fontStyle: 'italic' }}>
                    <td>{new Date(statement.period.from).toLocaleDateString()}</td>
                    <td><span style={{ color: 'var(--text-tertiary)' }}>—</span></td>
                    <td><span style={{ color: 'var(--text-tertiary)' }}>—</span></td>
                    <td><span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Opening Balance</span></td>
                    <td className="text-right"><span style={{ color: 'var(--text-tertiary)' }}>—</span></td>
                    <td className="text-right"><span style={{ color: 'var(--text-tertiary)' }}>—</span></td>
                    <td className="text-right">
                      <span className="balance-cell">{formatCurrency(statement.openingBalance)}</span>
                    </td>
                  </tr>

                  {statement.transactions.length === 0 ? (
                    <tr>
                      <td colSpan={7}>
                        <div className="ar-empty">No transactions in this period.</div>
                      </td>
                    </tr>
                  ) : (
                    statement.transactions.map((txn, i) => (
                      <tr key={i}>
                        <td>{txn.date}</td>
                        <td>
                          <span className={`ar-status ar-status--${txn.type === 'invoice' ? 'pending' : 'confirmed'}`}>
                            {typeLabel(txn.type)}
                          </span>
                        </td>
                        <td><span className="cell-mono">{txn.reference}</span></td>
                        <td>
                          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {txn.description}
                          </div>
                        </td>
                        <td className="text-right">
                          {txn.debit > 0 ? (
                            <span className="debit-cell">{formatCurrency(txn.debit)}</span>
                          ) : (
                            <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                          )}
                        </td>
                        <td className="text-right">
                          {txn.credit > 0 ? (
                            <span className="credit-cell">{formatCurrency(txn.credit)}</span>
                          ) : (
                            <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                          )}
                        </td>
                        <td className="text-right">
                          <span className="balance-cell">{formatCurrency(txn.balance)}</span>
                        </td>
                      </tr>
                    ))
                  )}

                  {/* Closing balance row */}
                  <tr style={{ fontWeight: 700, background: 'rgba(255,255,255,0.02)' }}>
                    <td colSpan={4} style={{ textAlign: 'right', paddingRight: 20 }}>
                      <span style={{ fontWeight: 800, color: 'var(--text-primary)' }}>Closing Balance</span>
                    </td>
                    <td className="text-right">
                      <span className="debit-cell" style={{ fontWeight: 800 }}>
                        {formatCurrency(statement.transactions.reduce((s, t) => s + t.debit, 0))}
                      </span>
                    </td>
                    <td className="text-right">
                      <span className="credit-cell" style={{ fontWeight: 800 }}>
                        {formatCurrency(statement.transactions.reduce((s, t) => s + t.credit, 0))}
                      </span>
                    </td>
                    <td className="text-right">
                      <span className="balance-cell" style={{
                        fontSize: 15,
                        color: statement.closingBalance > 0 ? '#f87171' : statement.closingBalance < 0 ? '#34d399' : 'var(--text-primary)',
                      }}>
                        {formatCurrency(statement.closingBalance)}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>
        </>
      )}

      {/* Empty state before generating */}
      {!statement && !isFetching && (
        <div style={{
          textAlign: 'center', padding: '80px 20px', color: 'var(--text-tertiary)',
        }}>
          <FileText size={48} style={{ marginBottom: 16, opacity: 0.3 }} />
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Select a tenant and date range</div>
          <div style={{ fontSize: 13 }}>Then click "Generate" to view their account statement</div>
        </div>
      )}
      </section>
    </div>
  );
}
