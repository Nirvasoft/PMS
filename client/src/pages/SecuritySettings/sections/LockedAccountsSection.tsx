import { useState, useEffect, useMemo } from 'react';
import { AlertTriangle, Loader2, ChevronLeft, ChevronRight, X, Unlock } from 'lucide-react';
import toast from 'react-hot-toast';
import { useGetDevicesQuery, useGetLockedAccountsQuery, useGetLockableUsersQuery, useLockAccountMutation, useUnlockAccountMutation, useLockDeviceMutation, useUnlockDeviceMutation, useUnlockAllAccountsMutation } from '../../../store/api/authApi';
import { useAppSelector } from '../../../store';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PAGE_SIZE, extractError, type SecurityUserRef } from '../securityHelpers';

/* ─── Tab 8: Locked Accounts (Admin Only) ────────────────────── */

const LOCKED_ACCOUNT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'lockType',
    label: 'Type',
    options: [
      { value: 'manual', label: 'Manual Lock' },
      { value: 'auto', label: 'Auto-Lock' },
    ],
  },
  {
    key: 'lockStatus',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active Lock' },
      { value: 'expired', label: 'Expired (Auto-unlocks on login)' },
    ],
  },
  {
    key: 'targetType',
    label: 'Target',
    options: [
      { value: 'user', label: 'User Account' },
      { value: 'device', label: 'Device' },
    ],
  },
];

function formatRemainingUnlock(autoUnlockAt: string | null, isExpired: boolean): string {
  if (!autoUnlockAt) return 'Admin unlock only';
  if (isExpired) return 'Expired';
  const diffMins = Math.max(1, Math.ceil((new Date(autoUnlockAt).getTime() - Date.now()) / 60000));
  if (diffMins < 60) return `In ${diffMins}m (${new Date(autoUnlockAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
  const hrs = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  return `In ${hrs}h${mins > 0 ? ` ${mins}m` : ''}`;
}

export default function LockedAccountsSection({
  showLockModal,
  preselectedDeviceId,
  onCloseLockModal,
}: {
  showLockModal: boolean;
  preselectedDeviceId?: string | null;
  onCloseLockModal: () => void;
}) {
  const confirmDialog = useConfirm();
  const currentUserId = useAppSelector((s) => s.auth.user?.id);
  const { data, isLoading } = useGetLockedAccountsQuery();
  const { data: lockableData, isLoading: loadingLockable } = useGetLockableUsersQuery(undefined, {
    skip: !showLockModal,
  });
  const { data: allDevicesData, isLoading: loadingDevices } = useGetDevicesQuery(
    { scope: 'all' },
    { skip: !showLockModal },
  );
  const [lockAccount, { isLoading: lockingUser }] = useLockAccountMutation();
  const [lockDevice, { isLoading: lockingDevice }] = useLockDeviceMutation();
  const locking = lockingUser || lockingDevice;
  const [unlockAccount] = useUnlockAccountMutation();
  const [unlockDevice] = useUnlockDeviceMutation();
  const [unlockAllAccounts, { isLoading: unlockingAll }] = useUnlockAllAccountsMutation();

  const [search, setSearch] = useState('');
  const [lockTypeFilter, setLockTypeFilter] = useState('');
  const [lockStatusFilter, setLockStatusFilter] = useState('');
  const [targetTypeFilter, setTargetTypeFilter] = useState('');
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [lockTargetType, setLockTargetType] = useState<'user' | 'device'>('user');
  const [selectedLockUserId, setSelectedLockUserId] = useState('');
  const [selectedLockDeviceId, setSelectedLockDeviceId] = useState('');
  const [lockReason, setLockReason] = useState('');
  const [lockDurationPreset, setLockDurationPreset] = useState<'15' | '30' | '60' | '1440' | 'custom' | 'indefinite'>('30');
  const [customLockMins, setCustomLockMins] = useState('45');
  const [lockSubmitted, setLockSubmitted] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (showLockModal && preselectedDeviceId) {
      setLockTargetType('device');
      setSelectedLockDeviceId(preselectedDeviceId);
    }
  }, [showLockModal, preselectedDeviceId]);

  // Refresh countdown display every 30s only when there is at least one active timed lock
  const hasActiveTimedLock = useMemo(
    () => (data?.data ?? []).some((a) => Boolean(a.autoUnlockAt) && !a.isExpired),
    [data?.data],
  );
  useEffect(() => {
    if (!hasActiveTimedLock) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [hasActiveTimedLock]);

  const lockedAccounts = useMemo(() => data?.data ?? [], [data?.data]);
  const lockableUsers = useMemo(() => lockableData?.data ?? [], [lockableData?.data]);
  const lockableDevices = useMemo(() => {
    const raw = allDevicesData?.data ?? [];
    return raw.filter((d) => {
      const u = d.user as SecurityUserRef | undefined;
      const ownerId = (d.userId as string) || u?.id;
      const isOwn = Boolean(currentUserId && ownerId === currentUserId);
      const isCurrent = Boolean(d.isCurrent);
      const isLockedRaw = Boolean(d.isLocked);
      const lockedUntilStr = (d.lockedUntil as string | null) || null;
      const isLockedActive =
        isLockedRaw && (!lockedUntilStr || new Date(lockedUntilStr).getTime() > Date.now());
      return !isCurrent && !isOwn && !u?.isSuperAdmin && !isLockedActive;
    });
  }, [allDevicesData?.data, currentUserId]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lockedAccounts.filter((acc) => {
      const rowTarget = acc.targetType ?? 'user';
      if (targetTypeFilter && rowTarget !== targetTypeFilter) return false;
      if (lockTypeFilter === 'manual' && !acc.isManualLock) return false;
      if (lockTypeFilter === 'auto' && acc.isManualLock) return false;
      if (lockStatusFilter === 'active' && acc.isExpired) return false;
      if (lockStatusFilter === 'expired' && !acc.isExpired) return false;
      if (q) {
        const hay = `${acc.fullName} ${acc.email} ${acc.deviceName || ''} ${acc.lockedReason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lockedAccounts, search, targetTypeFilter, lockTypeFilter, lockStatusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedAccounts = filteredAccounts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleCloseLockModal = () => {
    setLockTargetType('user');
    setSelectedLockUserId('');
    setSelectedLockDeviceId('');
    setLockReason('');
    setLockDurationPreset('30');
    setCustomLockMins('45');
    setLockSubmitted(false);
    onCloseLockModal();
  };

  const resolvedDurationMinutes: number | null = useMemo(() => {
    if (lockDurationPreset === 'indefinite') return null;
    if (lockDurationPreset === 'custom') {
      const parsed = Math.round(Number(customLockMins));
      return Number.isFinite(parsed) && parsed >= 1 && parsed <= 43200 ? parsed : NaN;
    }
    return Number(lockDurationPreset);
  }, [lockDurationPreset, customLockMins]);

  const formatLockDuration = (mins: number): string => {
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const remMins = mins % 60;
    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (remMins > 0 || parts.length === 0) parts.push(`${remMins}m`);
    return parts.join(' ');
  };

  const handleSubmitLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockSubmitted(true);
    if (lockTargetType === 'user' && !selectedLockUserId) return;
    if (lockTargetType === 'device' && !selectedLockDeviceId) return;
    if (resolvedDurationMinutes !== null && Number.isNaN(resolvedDurationMinutes)) return;
    const timerNote = resolvedDurationMinutes
      ? ` for ${formatLockDuration(resolvedDurationMinutes)}`
      : ' (manual unlock required)';
    try {
      if (lockTargetType === 'device') {
        await lockDevice({
          deviceId: selectedLockDeviceId,
          reason: lockReason.trim() || undefined,
          durationMinutes: resolvedDurationMinutes,
        }).unwrap();
        const lockedDev = lockableDevices.find((d) => (d.id as string) === selectedLockDeviceId);
        const devLabel = (lockedDev?.deviceName as string) || 'device';
        toast.success(`Locked ${devLabel}${timerNote} and signed out its session`);
      } else {
        await lockAccount({
          userId: selectedLockUserId,
          reason: lockReason.trim() || undefined,
          durationMinutes: resolvedDurationMinutes,
        }).unwrap();
        const lockedUser = lockableUsers.find((u) => u.id === selectedLockUserId);
        toast.success(`Locked ${lockedUser?.fullName || 'account'}${timerNote} and signed out all sessions`);
      }
      handleCloseLockModal();
    } catch (err: unknown) {
      toast.error(extractError(err, lockTargetType === 'device' ? 'Failed to lock device' : 'Failed to lock account'));
    }
  };

  const handleUnlock = async (acc: { id: string; targetType?: 'user' | 'device'; fullName: string; deviceName?: string | null }) => {
    const isDevice = acc.targetType === 'device';
    const label = isDevice ? `${acc.deviceName || 'Device'} (${acc.fullName})` : acc.fullName;
    const prompt = isDevice
      ? `Unlock device "${acc.deviceName || 'Unknown Device'}" for "${acc.fullName}"?`
      : `Unlock account for "${acc.fullName}"? Failed login attempts will be reset to 0.`;
    if (!(await confirmDialog(prompt, { confirmText: 'Unlock' }))) {
      return;
    }
    setUnlockingId(acc.id);
    try {
      if (isDevice) {
        await unlockDevice(acc.id).unwrap();
      } else {
        await unlockAccount(acc.id).unwrap();
      }
      toast.success(`Unlocked ${label}`);
    } catch (err: unknown) {
      toast.error(extractError(err, isDevice ? 'Failed to unlock device' : 'Failed to unlock account'));
    } finally {
      setUnlockingId(null);
    }
  };

  const handleUnlockAll = async () => {
    if (
      !(await confirmDialog(
        `Unlock all ${lockedAccounts.length} locked item${lockedAccounts.length === 1 ? '' : 's'}?`,
        { confirmText: 'Unlock All' },
      ))
    ) {
      return;
    }
    try {
      const res = await unlockAllAccounts().unwrap();
      const count = res.data?.unlockedCount ?? 0;
      toast.success(`Unlocked ${count} item${count === 1 ? '' : 's'}`);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to unlock accounts'));
    }
  };

  return (
    <>
      <div className="users-toolbar">
        <SearchInput
          id="locked-accounts-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={LOCKED_ACCOUNT_FILTER_FIELDS}
          values={{ lockType: lockTypeFilter, lockStatus: lockStatusFilter, targetType: targetTypeFilter }}
          onChange={(key, value) => {
            if (key === 'lockType') setLockTypeFilter(value);
            else if (key === 'lockStatus') setLockStatusFilter(value);
            else if (key === 'targetType') setTargetTypeFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setLockTypeFilter('');
            setLockStatusFilter('');
            setTargetTypeFilter('');
            setPage(1);
          }}
        />
        {lockedAccounts.length > 1 && (
          <div className="sec-toolbar-actions">
            <button
              type="button"
              className="sec-toolbar-btn"
              disabled={unlockingAll}
              onClick={handleUnlockAll}
            >
              {unlockingAll ? <Loader2 size={14} className="spin" /> : <Unlock size={14} />}
              <span>Unlock All ({lockedAccounts.length})</span>
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={4} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="locked-accounts-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 240 }}>User / Device</th>
                    <th style={{ minWidth: 200 }}>Reason</th>
                    <th style={{ width: 130, textAlign: 'right' }}>Failed Attempts</th>
                    <th style={{ width: 175 }}>Locked At</th>
                    <th style={{ width: 175 }}>Unlock Policy</th>
                    <th style={{ width: 110, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {lockedAccounts.length === 0
                          ? 'No accounts or devices are currently locked.'
                          : 'No locked items match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedAccounts.map((acc) => {
                      const isDevice = acc.targetType === 'device';
                      return (
                      <tr key={`${acc.targetType ?? 'user'}-${acc.id}`}>
                        <td>
                          <div className="sec-locked-user-cell">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="sec-locked-user-name">
                                {isDevice ? (acc.deviceName || 'Unknown Device') : acc.fullName}
                              </span>
                              <span className={`status-badge ${isDevice ? 'info' : 'warning'}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                                {isDevice ? 'Device' : 'User Account'}
                              </span>
                            </div>
                            {isDevice ? (
                              <span className="sec-locked-user-email">
                                {acc.fullName}{acc.fullName !== acc.email ? ` · ${acc.email}` : ''}
                              </span>
                            ) : (
                              acc.fullName !== acc.email && (
                                <span className="sec-locked-user-email">{acc.email}</span>
                              )
                            )}
                          </div>
                        </td>
                        <td>{acc.lockedReason}</td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {isDevice ? <span className="text-muted">—</span> : acc.failedAttempts}
                        </td>
                        <td>
                          {acc.lockedAt ? new Date(acc.lockedAt).toLocaleString() : <span className="text-muted">—</span>}
                        </td>
                        <td>
                          {(() => {
                            const unlockMs = acc.autoUnlockAt ? new Date(acc.autoUnlockAt).getTime() : null;
                            const expiredNow = acc.isExpired || (unlockMs !== null && nowTick >= unlockMs);
                            if (acc.isManualLock && !acc.autoUnlockAt) {
                              return <span className="status-badge warning">Manual Lock</span>;
                            }
                            if (expiredNow) {
                              return <span className="status-badge active">Expired</span>;
                            }
                            return (
                              <span className="text-small">
                                {acc.isManualLock ? 'Timed · ' : ''}
                                {formatRemainingUnlock(acc.autoUnlockAt, expiredNow)}
                              </span>
                            );
                          })()}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="sec-unlock-btn"
                            disabled={unlockingId === acc.id}
                            onClick={() => handleUnlock(acc)}
                          >
                            {unlockingId === acc.id ? (
                              <Loader2 size={13} className="spin" />
                            ) : (
                              <Unlock size={13} />
                            )}
                            <span>Unlock</span>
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

          {filteredAccounts.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredAccounts.length)} of{' '}
                  {filteredAccounts.length}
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

      {showLockModal && (
        <div className="modal-overlay" onClick={handleCloseLockModal}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 480 }}>
            <div className="modal-header">
              <h2>Lock Account / Device</h2>
              <button type="button" className="btn-icon" onClick={handleCloseLockModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmitLock} className="modal-body" noValidate>
              <div className="sec-alert-banner is-warning" style={{ marginBottom: 16, minHeight: 54, alignItems: 'center' }}>
                <div className="sec-alert-banner-left">
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <span>
                    {lockTargetType === 'device'
                      ? lockDurationPreset === 'indefinite'
                        ? 'This device is signed out immediately and blocked from signing in until manually unlocked.'
                        : resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                          ? `This device is signed out immediately. Auto-unlocks in ${formatLockDuration(resolvedDurationMinutes)} (${new Date(Date.now() + resolvedDurationMinutes * 60000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}).`
                          : 'This device is signed out immediately. Auto-unlocks after the set duration.'
                      : lockDurationPreset === 'indefinite'
                        ? 'Signed out immediately from all devices. Remains locked until manually unlocked.'
                        : resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                          ? `Signed out immediately from all devices. Auto-unlocks in ${formatLockDuration(resolvedDurationMinutes)} (${new Date(Date.now() + resolvedDurationMinutes * 60000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}).`
                          : 'Signed out immediately from all devices. Auto-unlocks after the set duration.'}
                  </span>
                </div>
              </div>

              <div className="form-group">
                <label>Lock Target</label>
                <div className="sec-timer-chips">
                  <button
                    type="button"
                    className={`sec-timer-chip${lockTargetType === 'user' ? ' is-active' : ''}`}
                    onClick={() => {
                      setLockTargetType('user');
                      setLockSubmitted(false);
                    }}
                  >
                    User Account
                  </button>
                  <button
                    type="button"
                    className={`sec-timer-chip${lockTargetType === 'device' ? ' is-active' : ''}`}
                    onClick={() => {
                      setLockTargetType('device');
                      setLockSubmitted(false);
                    }}
                  >
                    Device
                  </button>
                </div>
              </div>

              {lockTargetType === 'user' ? (
                <div className="form-group">
                  <label>User *</label>
                  <select
                    className={`input-full${lockSubmitted && !selectedLockUserId ? ' input-error' : ''}`}
                    value={selectedLockUserId}
                    disabled={loadingLockable}
                    onChange={(e) => setSelectedLockUserId(e.target.value)}
                  >
                    <option value="">
                      {loadingLockable ? 'Loading users...' : 'Select a user to lock'}
                    </option>
                    {lockableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                        {u.roles.length > 0 ? ` (${u.roles.join(', ')})` : ''}
                      </option>
                    ))}
                  </select>
                  {lockSubmitted && !selectedLockUserId && (
                    <span className="field-error-text">Please select a user to lock</span>
                  )}
                </div>
              ) : (
                <div className="form-group">
                  <label>Device *</label>
                  <select
                    className={`input-full${lockSubmitted && !selectedLockDeviceId ? ' input-error' : ''}`}
                    value={selectedLockDeviceId}
                    disabled={loadingDevices}
                    onChange={(e) => setSelectedLockDeviceId(e.target.value)}
                  >
                    <option value="">
                      {loadingDevices ? 'Loading devices...' : 'Select a device to lock'}
                    </option>
                    {lockableDevices.map((d) => {
                      const devId = d.id as string;
                      const devName = (d.deviceName as string) || 'Unknown Device';
                      const u = d.user as SecurityUserRef | undefined;
                      const owner = u?.fullName || u?.email || 'Unknown User';
                      return (
                        <option key={devId} value={devId}>
                          {devName} — {owner}
                        </option>
                      );
                    })}
                  </select>
                  {lockSubmitted && !selectedLockDeviceId && (
                    <span className="field-error-text">Please select a device to lock</span>
                  )}
                </div>
              )}

              <div className="form-group">
                <label>Lock Timer</label>
                <div className="sec-timer-chips">
                  {(
                    [
                      { key: '15', label: '15 min' },
                      { key: '30', label: '30 min' },
                      { key: '60', label: '1 hour' },
                      { key: '1440', label: '24 hours' },
                      { key: 'custom', label: 'Custom' },
                      { key: 'indefinite', label: 'Indefinite' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`sec-timer-chip${lockDurationPreset === opt.key ? ' is-active' : ''}`}
                      onClick={() => setLockDurationPreset(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {lockDurationPreset === 'custom' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                    <input
                      type="number"
                      min={1}
                      max={43200}
                      className={`input-full${lockSubmitted && Number.isNaN(resolvedDurationMinutes) ? ' input-error' : ''}`}
                      value={customLockMins}
                      onChange={(e) => setCustomLockMins(e.target.value)}
                      placeholder="Minutes"
                      style={{ width: 110, flexShrink: 0 }}
                    />
                    <span className="sec-hint-text" style={{ whiteSpace: 'nowrap', margin: 0 }}>
                      min
                      {resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                        ? ` = ${formatLockDuration(resolvedDurationMinutes)}`
                        : ''}
                      {' · max 30d'}
                    </span>
                  </div>
                )}
                {lockSubmitted && lockDurationPreset === 'custom' && Number.isNaN(resolvedDurationMinutes) && (
                  <span className="field-error-text">Enter a valid duration between 1 and 43,200 minutes</span>
                )}
              </div>

              <div className="form-group">
                <label>Reason</label>
                <input
                  type="text"
                  className="input-full"
                  value={lockReason}
                  onChange={(e) => setLockReason(e.target.value)}
                  placeholder="e.g. Suspicious activity, employee offboarding"
                  maxLength={255}
                />
                <span className="sec-hint-text">
                  Shown in Locked Accounts and the Authentication Audit Log.
                </span>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn" onClick={handleCloseLockModal}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-danger" disabled={locking}>
                  {locking
                    ? 'Locking...'
                    : lockTargetType === 'device'
                      ? 'Lock Device'
                      : 'Lock Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

