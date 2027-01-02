import { useState, useEffect, useMemo } from 'react';
import { Loader2, ShieldCheck, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useGetMfaUsersQuery, useResetUserMfaMutation } from '../../../store/api/authApi';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PAGE_SIZE, extractError } from '../securityHelpers';

/* ─── Organization MFA Status (Super Admin inside MFA Tab) ───── */

const MFA_USER_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'mfaStatus',
    label: 'MFA Status',
    options: [
      { value: 'enabled', label: 'Enabled' },
      { value: 'disabled', label: 'Not Enabled' },
    ],
  },
];

export default function OrganizationMfaSection() {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetMfaUsersQuery();
  const [resetUserMfa] = useResetUserMfaMutation();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const users = useMemo(() => data?.data ?? [], [data?.data]);
  const summary = data?.meta ?? { total: users.length, enabled: 0, disabled: users.length };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'enabled' && !u.mfaEnabled) return false;
      if (statusFilter === 'disabled' && u.mfaEnabled) return false;
      if (q) {
        const hay = `${u.fullName} ${u.email} ${u.roles.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedUsers = filteredUsers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleResetMfa = async (id: string, displayName: string) => {
    if (
      !(await confirmDialog(
        `Reset two-factor authentication for "${displayName}"? They will be able to sign in without an authenticator code until they set up MFA again.`,
        { danger: true, confirmText: 'Reset MFA' },
      ))
    ) {
      return;
    }
    setResettingId(id);
    try {
      await resetUserMfa(id).unwrap();
      toast.success(`MFA reset for ${displayName}`);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to reset MFA'));
    } finally {
      setResettingId(null);
    }
  };

  return (
    <div className="sec-org-mfa-section">
      <div className="sec-org-mfa-head">
        <div>
          <h3 className="sec-org-mfa-title">Organization MFA Status</h3>
          <p className="sec-org-mfa-sub">
            Monitor two-factor authentication adoption and reset MFA for users who lost their authenticator device.
          </p>
        </div>
        <div className="sec-org-mfa-pill">
          <ShieldCheck size={14} />
          <span>
            <strong>{summary.enabled}</strong> / {summary.total} enabled
          </span>
        </div>
      </div>

      <div className="users-toolbar">
        <SearchInput
          id="mfa-users-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={MFA_USER_FILTER_FIELDS}
          values={{ mfaStatus: statusFilter }}
          onChange={(key, value) => {
            if (key === 'mfaStatus') setStatusFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={4} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="mfa-users-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 210 }}>User</th>
                    <th style={{ minWidth: 150 }}>Role</th>
                    <th style={{ width: 130 }}>MFA Status</th>
                    <th style={{ width: 120, textAlign: 'right' }}>Backup Codes</th>
                    <th style={{ width: 175 }}>Last Sign-In</th>
                    <th style={{ width: 115, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '40px 16px' }} className="text-muted">
                        No users match your search or filters.
                      </td>
                    </tr>
                  ) : (
                    pagedUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="sec-locked-user-cell">
                            <span className="sec-locked-user-name">{u.fullName}</span>
                            {u.fullName !== u.email && (
                              <span className="sec-locked-user-email">{u.email}</span>
                            )}
                          </div>
                        </td>
                        <td>{u.roles.length > 0 ? u.roles.join(', ') : <span className="text-muted">—</span>}</td>
                        <td>
                          {u.mfaEnabled ? (
                            <span className="status-badge active">Enabled</span>
                          ) : (
                            <span className="status-badge inactive">Not Enabled</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {u.mfaEnabled ? `${u.mfaBackupCodesCount} / 10` : <span className="text-muted">—</span>}
                        </td>
                        <td>
                          {u.lastLoginAt
                            ? new Date(u.lastLoginAt).toLocaleString()
                            : <span className="text-muted">Never</span>}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {u.mfaEnabled ? (
                            <button
                              type="button"
                              className="sec-reset-mfa-btn"
                              disabled={resettingId === u.id}
                              onClick={() => handleResetMfa(u.id, u.fullName)}
                            >
                              {resettingId === u.id ? (
                                <Loader2 size={13} className="spin" />
                              ) : (
                                <RotateCcw size={13} />
                              )}
                              <span>Reset</span>
                            </button>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredUsers.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredUsers.length)} of{' '}
                  {filteredUsers.length}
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
    </div>
  );
}

