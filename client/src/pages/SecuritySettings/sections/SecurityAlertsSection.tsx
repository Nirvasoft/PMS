import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { useGetSecurityAlertsQuery, useUpdateSecurityAlertsMutation, type SecurityAlertPrefs } from '../../../store/api/authApi';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { extractError, ToggleSwitch } from '../securityHelpers';

/* ─── Tab 5: Security & Login Alerts ─────────────────────────── */

const DEFAULT_ALERTS: SecurityAlertPrefs = {
  newDeviceLogin: { inApp: true, email: true },
  loginFailed: { inApp: true, email: true },
  accountLockout: { inApp: true, email: true },
  passwordChanged: { inApp: true, email: true },
  ipBlocked: { inApp: true, email: true },
};

const ALERT_ROWS: { key: keyof SecurityAlertPrefs; title: string; description: string }[] = [
  {
    key: 'newDeviceLogin',
    title: 'User Sign-In Activity',
    description: 'Notify Super Admins whenever any user or Super Admin signs in from any device or IP.',
  },
  {
    key: 'loginFailed',
    title: 'Failed Login Attempt',
    description: 'Notify Super Admins whenever an invalid password or MFA verification code is submitted.',
  },
  {
    key: 'accountLockout',
    title: 'Account Lockout',
    description: 'Notify Super Admins when repeated failed login attempts temporarily lock any user account.',
  },
  {
    key: 'passwordChanged',
    title: 'Password Changed',
    description: 'Notify Super Admins whenever any user updates their account password.',
  },
  {
    key: 'ipBlocked',
    title: 'Blocked IP Access Attempt',
    description: 'Notify Super Admins when a login or session is blocked by an active IP policy rule.',
  },
];

export default function SecurityAlertsSection() {
  const { data, isLoading } = useGetSecurityAlertsQuery();
  const [updateAlerts, { isLoading: saving }] = useUpdateSecurityAlertsMutation();
  const [prefs, setPrefs] = useState<SecurityAlertPrefs>(DEFAULT_ALERTS);
  const [savedSnapshot, setSavedSnapshot] = useState<SecurityAlertPrefs>(DEFAULT_ALERTS);

  useEffect(() => {
    if (data?.data) {
      const merged: SecurityAlertPrefs = { ...DEFAULT_ALERTS, ...data.data };
      setPrefs(merged);
      setSavedSnapshot(merged);
    }
  }, [data?.data]);

  const isDirty = JSON.stringify(prefs) !== JSON.stringify(savedSnapshot);

  const toggleChannel = (key: keyof SecurityAlertPrefs, channel: 'inApp' | 'email', next: boolean) => {
    setPrefs((prev) => ({
      ...prev,
      [key]: { ...prev[key], [channel]: next },
    }));
  };

  const handleSave = async () => {
    try {
      await updateAlerts(prefs).unwrap();
      setSavedSnapshot(prefs);
      toast.success('Security alert preferences saved');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to save alert preferences'));
    }
  };

  if (isLoading) return <TableSkeleton columns={3} rows={4} />;

  return (
    <div className="sec-panel">
      <div className="sec-panel-header">
        <div>
          <h2 className="sec-panel-title">Security Alerts (Super Admin)</h2>
          <p className="sec-panel-subtitle">
            Only Super Admins receive organization-wide security alerts across all users and Super Admin devices.
          </p>
        </div>
        <div className="sec-panel-actions">
          {isDirty && (
            <button type="button" className="btn" onClick={() => setPrefs(savedSnapshot)} disabled={saving}>
              Reset
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving || !isDirty}>
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </div>

      {ALERT_ROWS.map((row) => (
        <div key={row.key} className="sec-setting-row">
          <div className="sec-row-info">
            <p className="sec-row-title">{row.title}</p>
            <p className="sec-row-desc">{row.description}</p>
          </div>
          <div className="sec-row-control">
            <div className="sec-alert-channels">
              <label className="sec-channel-toggle">
                <span>In-App</span>
                <ToggleSwitch
                  checked={prefs[row.key].inApp}
                  onChange={(next) => toggleChannel(row.key, 'inApp', next)}
                  ariaLabel={`${row.title} in-app notification`}
                />
              </label>
              <label className="sec-channel-toggle">
                <span>Email</span>
                <ToggleSwitch
                  checked={prefs[row.key].email}
                  onChange={(next) => toggleChannel(row.key, 'email', next)}
                  ariaLabel={`${row.title} email notification`}
                />
              </label>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

