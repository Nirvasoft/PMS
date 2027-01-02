import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Smartphone, Tablet, Monitor, Trash2, Loader2, ChevronLeft, ChevronRight, X, LogOut, Unlock, Lock, Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import { useGetDevicesQuery, useRenameDeviceMutation, useRevokeDeviceMutation, useRevokeOtherDevicesMutation, useUnlockDeviceMutation } from '../../../store/api/authApi';
import { useAppDispatch, useAppSelector } from '../../../store';
import { clearAuth } from '../../../store/slices/authSlice';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { formatIpAddress } from '../../../utils/userAgent';
import { PAGE_SIZE, extractError } from '../securityHelpers';

/* ─── Tab 3: Active Devices (Standard Table + Revoke Others) ─── */

interface SecurityUserRef {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin?: boolean;
}

export default function DevicesSection({
  onTotalChange,
  onRequestLockDevice,
}: {
  onTotalChange: (total: number | null) => void;
  onRequestLockDevice: (deviceId: string) => void;
}) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const currentUserId = useAppSelector((s) => s.auth.user?.id);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [unlockingDeviceId, setUnlockingDeviceId] = useState<string | null>(null);
  const [unlockDevice] = useUnlockDeviceMutation();
  const [renamingDevice, setRenamingDevice] = useState<{ id: string; deviceName: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSubmitted, setRenameSubmitted] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [deviceTypeFilter, setDeviceTypeFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [page, setPage] = useState(1);

  const deviceQueryArg = useMemo(
    () => (scopeFilter === 'mine' ? ({ scope: 'mine' as const }) : undefined),
    [scopeFilter],
  );
  const { data, isLoading } = useGetDevicesQuery(deviceQueryArg, {
    refetchOnFocus: true,
    refetchOnReconnect: true,
    refetchOnMountOrArgChange: true,
  });
  const [renameDevice, { isLoading: savingRename }] = useRenameDeviceMutation();
  const [revokeDevice] = useRevokeDeviceMutation();
  const [revokeOtherDevices, { isLoading: revokingOthers }] = useRevokeOtherDevicesMutation();

  const devices = useMemo(() => data?.data ?? [], [data?.data]);

  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) {
      const u = d.user as SecurityUserRef | undefined;
      if (u?.id && !map.has(u.id)) {
        map.set(u.id, u.fullName && u.fullName !== u.email ? `${u.fullName} (${u.email})` : u.email);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [devices]);

  const filterFields = useMemo<FilterFieldDef[]>(() => {
    const fields: FilterFieldDef[] = [
      {
        key: 'scope',
        label: 'Scope',
        options: [
          { value: 'all', label: 'All Users' },
          { value: 'mine', label: 'My Devices' },
        ],
      },
    ];
    if (scopeFilter !== 'mine' && userOptions.length > 1) {
      fields.push({
        key: 'userId',
        label: 'User',
        options: userOptions,
      });
    }
    fields.push(
      {
        key: 'deviceType',
        label: 'Type',
        options: [
          { value: 'desktop', label: 'Desktop' },
          { value: 'mobile', label: 'Mobile' },
          { value: 'tablet', label: 'Tablet' },
        ],
      },
      {
        key: 'session',
        label: 'Session',
        options: [
          { value: 'current', label: 'Current Device' },
          { value: 'other', label: 'Other Devices' },
        ],
      },
    );
    return fields;
  }, [scopeFilter, userOptions]);

  const otherOwnDevicesCount = useMemo(
    () =>
      devices.filter((d) => {
        const ownerId = (d.userId as string) || (d.user as SecurityUserRef | undefined)?.id;
        return (!currentUserId || ownerId === currentUserId) && !d.isCurrent;
      }).length,
    [devices, currentUserId],
  );

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      const dtype = ((d.deviceType as string) || 'desktop').toLowerCase();
      const isCurrent = Boolean(d.isCurrent);
      const u = d.user as SecurityUserRef | undefined;
      const ownerId = (d.userId as string) || u?.id || '';
      if (userFilter && ownerId !== userFilter) return false;
      if (deviceTypeFilter && dtype !== deviceTypeFilter) return false;
      if (sessionFilter === 'current' && !isCurrent) return false;
      if (sessionFilter === 'other' && isCurrent) return false;
      if (q) {
        const hay = [
          u?.fullName,
          u?.email,
          d.deviceName,
          d.os,
          d.browser,
          d.lastIp ? formatIpAddress(d.lastIp) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, search, userFilter, deviceTypeFilter, sessionFilter]);

  useEffect(() => {
    onTotalChange(isLoading && !data ? null : filteredDevices.length);
  }, [isLoading, data, filteredDevices.length, onTotalChange]);

  const totalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedDevices = filteredDevices.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleRevoke = async (
    id: string,
    isCurrent: boolean,
    deviceName: string,
    ownerLabel?: string,
    isOwnDevice?: boolean,
  ) => {
    const promptMsg = isCurrent
      ? 'Revoke your current device? You will be signed out immediately.'
      : !isOwnDevice && ownerLabel
        ? `Revoke "${deviceName}" for ${ownerLabel}? They will be signed out immediately.`
        : `Revoke "${deviceName}"? It will be signed out immediately.`;
    if (!(await confirmDialog(promptMsg, { danger: true, confirmText: 'Revoke' }))) return;
    setRevokingId(id);
    try {
      await revokeDevice(id).unwrap();
      if (isCurrent) {
        toast.success('Device revoked — signing out');
        dispatch(clearAuth());
        navigate('/login', { replace: true });
      } else {
        toast.success('Device revoked');
      }
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to revoke device'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    if (
      !(await confirmDialog(
        `Sign out all ${otherOwnDevicesCount} of your other device${otherOwnDevicesCount === 1 ? '' : 's'}? Your current session will stay active.`,
        { danger: true, confirmText: 'Sign Out Others' },
      ))
    ) {
      return;
    }
    try {
      const res = await revokeOtherDevices().unwrap();
      const count = res.data?.revokedCount ?? 0;
      toast.success(
        count > 0
          ? `Signed out ${count} other device${count === 1 ? '' : 's'}`
          : 'No other active devices found',
      );
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to revoke other devices'));
    }
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    setRenameSubmitted(true);
    const trimmed = renameValue.trim();
    if (!renamingDevice || !trimmed) return;
    try {
      await renameDevice({ deviceId: renamingDevice.id, deviceName: trimmed }).unwrap();
      toast.success('Device label updated');
      setRenamingDevice(null);
      setRenameValue('');
      setRenameSubmitted(false);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to rename device'));
    }
  };

  return (
    <>
      <div className="users-toolbar">
        <SearchInput
          id="devices-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            scope: scopeFilter,
            userId: userFilter,
            deviceType: deviceTypeFilter,
            session: sessionFilter,
          }}
          onChange={(key, value) => {
            if (key === 'scope') {
              setScopeFilter(value);
              if (value === 'mine') setUserFilter('');
            } else if (key === 'userId') {
              setUserFilter(value);
            } else if (key === 'deviceType') {
              setDeviceTypeFilter(value);
            } else if (key === 'session') {
              setSessionFilter(value);
            }
            setPage(1);
          }}
          onClearAll={() => {
            setScopeFilter('');
            setUserFilter('');
            setDeviceTypeFilter('');
            setSessionFilter('');
            setPage(1);
          }}
        />
        {otherOwnDevicesCount > 0 && (
          <div className="sec-toolbar-actions">
            <button
              type="button"
              className="sec-toolbar-btn is-danger"
              disabled={revokingOthers}
              onClick={handleRevokeOthers}
              title="Sign out all of your own other devices"
            >
              {revokingOthers ? <Loader2 size={14} className="spin" /> : <LogOut size={14} />}
              <span>Revoke My Others ({otherOwnDevicesCount})</span>
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="devices-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 190 }}>User</th>
                    <th style={{ minWidth: 210 }}>Device</th>
                    <th style={{ minWidth: 170 }}>OS / Browser</th>
                    <th style={{ width: 145 }}>IP Address</th>
                    <th style={{ width: 175 }}>Last Seen</th>
                    <th style={{ width: 128, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedDevices.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {devices.length === 0
                          ? 'No registered devices yet. Sign in again to register this device.'
                          : 'No devices match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedDevices.map((d) => {
                      const id = d.id as string;
                      const deviceName = (d.deviceName as string) || 'Unknown Device';
                      const deviceType = ((d.deviceType as string) || 'desktop').toLowerCase();
                      const isCurrent = Boolean(d.isCurrent);
                      const isLockedRaw = Boolean(d.isLocked);
                      const lockedUntilStr = (d.lockedUntil as string | null) || null;
                      const isDeviceLocked =
                        isLockedRaw && (!lockedUntilStr || new Date(lockedUntilStr).getTime() > Date.now());
                      const u = d.user as SecurityUserRef | undefined;
                      const ownerId = (d.userId as string) || u?.id;
                      const isOwnDevice = Boolean(currentUserId && ownerId === currentUserId);
                      const canLockDevice = !isCurrent && !isOwnDevice && !u?.isSuperAdmin;
                      const ownerLabel = u?.fullName || u?.email || '';
                      const osBrowser = [d.os as string | null, d.browser as string | null]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <tr key={id}>
                          <td>
                            {u ? (
                              <div className="sec-locked-user-cell">
                                <span className="sec-locked-user-name">{u.fullName}</span>
                                <span className="sec-locked-user-email">{u.email}</span>
                              </div>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td>
                            <div className="sec-device-cell">
                              <span className="sec-device-icon" aria-hidden="true">
                                {deviceType === 'mobile' ? (
                                  <Smartphone size={16} />
                                ) : deviceType === 'tablet' ? (
                                  <Tablet size={16} />
                                ) : (
                                  <Monitor size={16} />
                                )}
                              </span>
                              <div className="sec-device-name-wrap">
                                <span className="sec-device-name">{deviceName}</span>
                                {isCurrent && <span className="status-badge active">Current</span>}
                                {isDeviceLocked && <span className="status-badge danger">Locked</span>}
                              </div>
                            </div>
                          </td>
                          <td>{osBrowser || <span className="text-muted">—</span>}</td>
                          <td className="text-mono">
                            {d.lastIp ? formatIpAddress(d.lastIp) : <span className="text-muted">—</span>}
                          </td>
                          <td>
                            {d.lastSeenAt
                              ? new Date(d.lastSeenAt as string).toLocaleString()
                              : <span className="text-muted">Never</span>}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="sec-row-actions-group">
                              <button
                                type="button"
                                className="sec-row-action-btn"
                                onClick={() => {
                                  setRenamingDevice({ id, deviceName });
                                  setRenameValue(deviceName);
                                  setRenameSubmitted(false);
                                }}
                                title="Rename device"
                                aria-label={`Rename ${deviceName}`}
                              >
                                <Pencil size={14} />
                              </button>
                              {canLockDevice && (
                                isDeviceLocked ? (
                                  <button
                                    type="button"
                                    className="sec-row-action-btn"
                                    disabled={unlockingDeviceId === id}
                                    onClick={async () => {
                                      if (
                                        !(await confirmDialog(`Unlock device "${deviceName}" for ${ownerLabel}?`, {
                                          confirmText: 'Unlock',
                                        }))
                                      ) {
                                        return;
                                      }
                                      setUnlockingDeviceId(id);
                                      try {
                                        await unlockDevice(id).unwrap();
                                        toast.success(`Unlocked ${deviceName}`);
                                      } catch (err: unknown) {
                                        toast.error(extractError(err, 'Failed to unlock device'));
                                      } finally {
                                        setUnlockingDeviceId(null);
                                      }
                                    }}
                                    title="Unlock device"
                                    aria-label={`Unlock ${deviceName}`}
                                  >
                                    {unlockingDeviceId === id ? (
                                      <Loader2 size={14} className="spin" />
                                    ) : (
                                      <Unlock size={14} />
                                    )}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="sec-row-action-btn is-danger"
                                    onClick={() => onRequestLockDevice(id)}
                                    title="Lock device"
                                    aria-label={`Lock ${deviceName}`}
                                  >
                                    <Lock size={14} />
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                className="sec-row-action-btn is-danger"
                                disabled={revokingId === id}
                                onClick={() => handleRevoke(id, isCurrent, deviceName, ownerLabel, isOwnDevice)}
                                title="Revoke device"
                                aria-label={`Revoke ${deviceName}`}
                              >
                                {revokingId === id ? (
                                  <Loader2 size={14} className="spin" />
                                ) : (
                                  <Trash2 size={14} />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredDevices.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredDevices.length)} of{' '}
                  {filteredDevices.length}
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

      {renamingDevice && (
        <div className="modal-overlay" onClick={() => setRenamingDevice(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h2>Rename Device</h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setRenamingDevice(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveRename} className="modal-body" noValidate>
              <div className="form-group">
                <label>Device Label *</label>
                <input
                  type="text"
                  className={`input-full${renameSubmitted && !renameValue.trim() ? ' input-error' : ''}`}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder="e.g. Reception PC, Finance Laptop, MD iPhone"
                  maxLength={100}
                  autoFocus
                />
                {renameSubmitted && !renameValue.trim() && (
                  <span className="field-error-text">Device label is required</span>
                )}
                <span className="sec-hint-text">
                  Custom labels are preserved across future sign-ins for easier device tracking.
                </span>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setRenamingDevice(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingRename}>
                  {savingRename ? 'Saving...' : 'Save Label'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

