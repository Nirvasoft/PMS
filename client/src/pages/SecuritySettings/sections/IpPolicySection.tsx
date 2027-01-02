import { useState, useEffect, useMemo } from 'react';
import { Trash2, AlertTriangle, ChevronLeft, ChevronRight, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useGetIpPoliciesQuery, useCreateIpPolicyMutation, useToggleIpPolicyMutation, useDeleteIpPolicyMutation } from '../../../store/api/authApi';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PAGE_SIZE, extractError, ToggleSwitch } from '../securityHelpers';

/* ─── Tab 6: IP Access Policy (Admin Only) ───────────────────── */

const IP_POLICY_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'policyType',
    label: 'Type',
    options: [
      { value: 'allow', label: 'Allow' },
      { value: 'deny', label: 'Block' },
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

export default function IpPolicySection({
  showAddModal,
  onCloseAddModal,
}: {
  showAddModal: boolean;
  onCloseAddModal: () => void;
}) {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetIpPoliciesQuery();
  const [togglePolicy] = useToggleIpPolicyMutation();
  const [deletePolicy] = useDeleteIpPolicyMutation();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const policies = useMemo(() => data?.data ?? [], [data?.data]);
  const currentIp = data?.meta?.currentIp || '';
  const currentIpAllowed = data?.meta?.currentIpAllowed ?? true;

  const filteredPolicies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies.filter((p) => {
      const ruleType = String(p.policyType ?? p.type ?? 'allow');
      const isActive = p.isActive !== false;
      if (typeFilter && ruleType !== typeFilter) return false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (q) {
        const cidr = String(p.cidr ?? p.ipAddress ?? '').toLowerCase();
        const desc = String(p.description ?? '').toLowerCase();
        if (!cidr.includes(q) && !desc.includes(q)) return false;
      }
      return true;
    });
  }, [policies, search, typeFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPolicies.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedPolicies = filteredPolicies.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleToggle = async (id: string, nextActive: boolean) => {
    setTogglingId(id);
    try {
      const res = await togglePolicy({ id, isActive: nextActive }).unwrap();
      const kicked = Math.max(res?.meta?.revokedSessions ?? 0, res?.meta?.kickedSockets ?? 0);
      toast.success(
        nextActive
          ? kicked > 0
            ? `IP rule enabled — signed out ${kicked} active session${kicked === 1 ? '' : 's'}`
            : 'IP rule enabled'
          : 'IP rule disabled',
      );
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to update rule status'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string, cidr: string) => {
    if (
      !(await confirmDialog(`Delete IP rule "${cidr}"?`, {
        danger: true,
        confirmText: 'Delete',
      }))
    ) {
      return;
    }
    try {
      await deletePolicy(id).unwrap();
      toast.success('IP rule deleted');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to delete IP rule'));
    }
  };

  const hasActiveAllowRules = useMemo(
    () => policies.some((p) => p.isActive !== false && String(p.policyType ?? p.type) === 'allow'),
    [policies],
  );

  return (
    <>
      {!currentIpAllowed && currentIp && (
        <div className="sec-alert-banner is-warning">
          <div className="sec-alert-banner-left">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Self-lockout warning:</strong> Your current IP (<code className="text-mono">{currentIp}</code>) is not permitted by the active IP policies. Add <code className="text-mono">{currentIp}/32</code> as an Allow rule before signing out.
            </span>
          </div>
        </div>
      )}

      <div className="users-toolbar">
        <SearchInput
          id="ip-policy-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={IP_POLICY_FILTER_FIELDS}
          values={{
            policyType: typeFilter,
            status: statusFilter,
          }}
          onChange={(key, value) => {
            if (key === 'policyType') setTypeFilter(value);
            else if (key === 'status') setStatusFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setTypeFilter('');
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="ip-policies-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 180 }}>IP / CIDR</th>
                    <th style={{ width: 110 }}>Type</th>
                    <th style={{ minWidth: 200 }}>Description</th>
                    <th style={{ width: 110 }}>Status</th>
                    <th style={{ width: 90, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPolicies.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {policies.length === 0
                          ? 'No IP policies configured. All IP addresses are currently allowed.'
                          : 'No IP policies match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedPolicies.map((p) => {
                      const id = p.id as string;
                      const ruleType = String(p.policyType ?? p.type ?? 'allow');
                      const ruleCidr = String(p.cidr ?? p.ipAddress ?? '');
                      const isAllow = ruleType === 'allow';
                      const isActive = p.isActive !== false;

                      return (
                        <tr key={id} style={{ opacity: isActive ? 1 : 0.65 }}>
                          <td className="text-mono">{ruleCidr}</td>
                          <td>
                            <span className={`status-badge ${isAllow ? 'active' : 'danger'}`}>
                              {isAllow ? 'Allow' : 'Block'}
                            </span>
                          </td>
                          <td>{(p.description as string) || <span className="text-muted">—</span>}</td>
                          <td>
                            <ToggleSwitch
                              checked={isActive}
                              disabled={togglingId === id}
                              onChange={(next) => handleToggle(id, next)}
                              ariaLabel={`Toggle rule ${ruleCidr}`}
                            />
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="sec-row-action-btn is-danger"
                              onClick={() => handleDelete(id, ruleCidr)}
                              title="Delete rule"
                              aria-label={`Delete ${ruleCidr}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredPolicies.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredPolicies.length)} of{' '}
                  {filteredPolicies.length}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {showAddModal && (
        <AddIpPolicyModal
          currentIp={currentIp}
          hasActiveAllowRules={hasActiveAllowRules}
          currentIpAllowed={currentIpAllowed}
          onClose={onCloseAddModal}
        />
      )}
    </>
  );
}

function AddIpPolicyModal({
  currentIp,
  hasActiveAllowRules,
  currentIpAllowed,
  onClose,
}: {
  currentIp: string;
  hasActiveAllowRules: boolean;
  currentIpAllowed: boolean;
  onClose: () => void;
}) {
  const [createPolicy, { isLoading: creating }] = useCreateIpPolicyMutation();
  const [cidr, setCidr] = useState('');
  const [policyType, setPolicyType] = useState<'allow' | 'deny'>('allow');
  const [description, setDescription] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const trimmedCidr = cidr.trim();
  const isIpv6 = currentIp.includes(':');
  const currentIpWithPrefix = currentIp ? `${currentIp}/${isIpv6 ? 128 : 32}` : '';

  const mayLockOutSelf =
    Boolean(currentIp) &&
    policyType === 'allow' &&
    !hasActiveAllowRules &&
    Boolean(trimmedCidr) &&
    trimmedCidr !== currentIp &&
    trimmedCidr !== currentIpWithPrefix &&
    trimmedCidr !== '0.0.0.0/0' &&
    trimmedCidr !== '::/0';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!trimmedCidr) return;
    try {
      const res = await createPolicy({
        cidr: trimmedCidr,
        policyType,
        ...(description.trim() ? { description: description.trim() } : {}),
      }).unwrap();
      const kicked = Math.max(res?.meta?.revokedSessions ?? 0, res?.meta?.kickedSockets ?? 0);
      toast.success(
        kicked > 0
          ? `IP policy added — signed out ${kicked} active session${kicked === 1 ? '' : 's'}`
          : 'IP policy added',
      );
      onClose();
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to add IP policy'));
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div className="modal-header">
          <h2>Add IP Policy Rule</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          {currentIp && (
            <div className="sec-current-ip-bar">
              <span>
                Your current IP: <strong className="text-mono">{currentIp}</strong>
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  setCidr(currentIpWithPrefix);
                  setPolicyType('allow');
                  if (!description.trim()) setDescription('Current Admin IP');
                }}
              >
                Use Current IP ({isIpv6 ? '/128' : '/32'})
              </button>
            </div>
          )}

          {(mayLockOutSelf || (!currentIpAllowed && policyType === 'deny')) && (
            <div className="sec-alert-banner is-warning" style={{ marginBottom: 14 }}>
              <div className="sec-alert-banner-left">
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <span>
                  Adding your first <strong>Allow</strong> rule blocks all other IPs. Make sure your own IP ({currentIp}) is also allowed so you don&apos;t lock yourself out.
                </span>
              </div>
            </div>
          )}

          <div className="form-group">
            <label>IP Address / CIDR *</label>
            <input
              className={`input-full${submitted && !trimmedCidr ? ' input-error' : ''}`}
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="e.g. 203.81.70.12/32 or 192.168.1.0/24"
              autoFocus
            />
            {submitted && !trimmedCidr ? (
              <span className="field-error-text">IP address or CIDR is required</span>
            ) : (
              <span className="sec-hint-text">
                Single IP: x.x.x.x/32 · Subnet range: 192.168.1.0/24
              </span>
            )}
          </div>

          <div className="form-group">
            <label>Rule Type</label>
            <select
              className="input-full"
              value={policyType}
              onChange={(e) => setPolicyType(e.target.value as 'allow' | 'deny')}
            >
              <option value="allow">Allow (Whitelist)</option>
              <option value="deny">Block (Blacklist)</option>
            </select>
          </div>

          <div className="form-group">
            <label>Description</label>
            <input
              className="input-full"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Head Office Wi-Fi, VPN Gateway"
              maxLength={255}
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose} disabled={creating}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Adding...' : 'Add Rule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

