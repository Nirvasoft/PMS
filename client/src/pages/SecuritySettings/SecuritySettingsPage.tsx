import { useState, useMemo, lazy, Suspense } from 'react';
import {
  Shield,
  Plus,
  Lock,
  Activity,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { UserTraceMapPanel } from './UserTraceMapPanel';
import {
  useGetIpPoliciesQuery,
  useGetLockedAccountsQuery,
  useGetMeQuery,
} from '../../store/api/authApi';
import { useAppSelector } from '../../store';
import './SecuritySettingsPage.css';

const ChangePasswordSection = lazy(() => import('./sections/ChangePasswordSection'));
const MfaSetupSection = lazy(() => import('./sections/MfaSetupSection'));
const OrganizationMfaSection = lazy(() => import('./sections/OrganizationMfaSection'));
const DevicesSection = lazy(() => import('./sections/DevicesSection'));
const AuditLogSection = lazy(() => import('./sections/AuditLogSection'));
const SecurityAlertsSection = lazy(() => import('./sections/SecurityAlertsSection'));
const IpPolicySection = lazy(() => import('./sections/IpPolicySection'));
const PasswordPolicySection = lazy(() => import('./sections/PasswordPolicySection'));
const LockedAccountsSection = lazy(() => import('./sections/LockedAccountsSection'));

type TabId = 'password' | 'mfa' | 'devices' | 'audit' | 'alerts' | 'ip-policy' | 'pw-policy' | 'locked-accounts';

export default function SecuritySettingsPage() {
  const authUser = useAppSelector((s) => s.auth.user);
  const mustChangePassword = authUser?.mustChangePassword ?? false;
  const { data: meData } = useGetMeQuery();

  const roles = useMemo(() => {
    const meRoles = Array.isArray(meData?.data?.roles) ? (meData?.data?.roles as string[]) : [];
    return meRoles.length > 0 ? meRoles : (authUser?.roles ?? []);
  }, [meData?.data?.roles, authUser?.roles]);

  const [auditSubTab, setAuditSubTab] = useState<'trace-map' | 'auth-logs'>('trace-map');
  const isSuperAdmin = roles.includes('Super Admin');
  const mfaEnabled = Boolean(meData?.data?.mfaEnabled);
  const mfaRequired = Boolean(meData?.data?.mfaRequired);

  const [activeTab, setActiveTab] = useState<TabId>('password');
  const [showAddIpModal, setShowAddIpModal] = useState(false);
  const [showLockAccountModal, setShowLockAccountModal] = useState(false);
  const [preselectedLockDeviceId, setPreselectedLockDeviceId] = useState<string | null>(null);

  // Non-Super Admin users only see Password and MFA
  const allowedForNonSuperAdmin: TabId[] = ['password', 'mfa'];
  const normalizedTab: TabId =
    !isSuperAdmin && !allowedForNonSuperAdmin.includes(activeTab)
      ? 'password'
      : activeTab;
  const effectiveTab: TabId = mustChangePassword ? 'password' : normalizedTab;

  // Lightweight counts for the standard page header on list tabs (Super Admin only)
  const { data: ipPoliciesHeaderData, isLoading: ipHeaderLoading } = useGetIpPoliciesQuery(undefined, {
    skip: !isSuperAdmin || effectiveTab !== 'ip-policy',
  });
  const { data: lockedHeaderData, isLoading: lockedHeaderLoading } = useGetLockedAccountsQuery(undefined, {
    skip: !isSuperAdmin,
  });
  const lockedAccountsCount = lockedHeaderData?.data?.length ?? 0;
  const [devicesHeaderTotal, setDevicesHeaderTotal] = useState<number | null>(null);

  const headerCountText = (() => {
    if (effectiveTab === 'devices') {
      if (devicesHeaderTotal === null) return null;
      return `${devicesHeaderTotal} total`;
    }
    if (effectiveTab === 'ip-policy') {
      if (ipHeaderLoading && !ipPoliciesHeaderData) return null;
      return `${ipPoliciesHeaderData?.data?.length ?? 0} total`;
    }
    if (effectiveTab === 'locked-accounts') {
      if (lockedHeaderLoading && !lockedHeaderData) return null;
      return `${lockedAccountsCount} total`;
    }
    return '';
  })();

  const isListTab =
    effectiveTab === 'devices' ||
    effectiveTab === 'ip-policy' ||
    effectiveTab === 'locked-accounts';

  return (
    <div className="page-content">
      <div className="page-header">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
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
              <Shield size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Security Settings</h1>
              <p
                style={{
                  fontSize: '0.82rem',
                  color: 'var(--text-muted)',
                  margin: '2px 0 0',
                  minHeight: 18,
                  visibility: isListTab ? 'visible' : 'hidden',
                }}
                aria-hidden={!isListTab || undefined}
              >
                {isListTab ? (
                  headerCountText === null ? (
                    <span
                      className="pms-skeleton-line"
                      style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                    />
                  ) : (
                    headerCountText
                  )
                ) : (
                  '\u00A0'
                )}
              </p>
            </div>
          </div>

          {effectiveTab === 'locked-accounts' && isSuperAdmin ? (
            <button
              type="button"
              className="btn btn-danger"
              id="lock-account-btn"
              onClick={() => setShowLockAccountModal(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Lock size={14} /> Lock Account
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              id="add-ip-policy-btn"
              onClick={() => setShowAddIpModal(true)}
              tabIndex={effectiveTab === 'ip-policy' && isSuperAdmin ? undefined : -1}
              aria-hidden={!(effectiveTab === 'ip-policy' && isSuperAdmin) || undefined}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                visibility: effectiveTab === 'ip-policy' && isSuperAdmin ? 'visible' : 'hidden',
                pointerEvents: effectiveTab === 'ip-policy' && isSuperAdmin ? undefined : 'none',
              }}
            >
              <Plus size={14} /> New
            </button>
          )}
        </div>
      </div>

      {mustChangePassword && (
        <div className="sec-alert-banner is-danger">
          <div className="sec-alert-banner-left">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Password change required.</strong> You must change your password before you can continue using the system.
            </span>
          </div>
        </div>
      )}

      {!mustChangePassword && mfaRequired && !mfaEnabled && effectiveTab !== 'mfa' && (
        <div className="sec-alert-banner is-warning">
          <div className="sec-alert-banner-left">
            <ShieldCheck size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Two-factor authentication is required</strong> by your organization policy. Please set up MFA to secure your account.
            </span>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setActiveTab('mfa')}>
            Set Up MFA
          </button>
        </div>
      )}

      <div className="tabs" style={{ flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`tab ${effectiveTab === 'password' ? 'active' : ''}`}
          onClick={() => setActiveTab('password')}
        >
          Password
        </button>
        <button
          type="button"
          className={`tab ${effectiveTab === 'mfa' ? 'active' : ''}`}
          onClick={() => !mustChangePassword && setActiveTab('mfa')}
          disabled={mustChangePassword}
        >
          MFA
        </button>

        {isSuperAdmin && (
          <>
            <button
              type="button"
              className={`tab ${effectiveTab === 'devices' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('devices')}
              disabled={mustChangePassword}
            >
              Devices
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'audit' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('audit')}
              disabled={mustChangePassword}
            >
              Audit Log
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'alerts' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('alerts')}
              disabled={mustChangePassword}
            >
              Alerts
            </button>
            <span className="sec-tabs-divider" aria-hidden="true" />
            <button
              type="button"
              className={`tab ${effectiveTab === 'ip-policy' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('ip-policy')}
              disabled={mustChangePassword}
            >
              IP Policy
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'pw-policy' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('pw-policy')}
              disabled={mustChangePassword}
            >
              Password Policy
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'locked-accounts' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('locked-accounts')}
              disabled={mustChangePassword}
            >
              Locked Accounts
              {lockedAccountsCount > 0 && <span className="sec-tab-count">{lockedAccountsCount}</span>}
            </button>
          </>
        )}
      </div>

      <div className="tab-content">
        <Suspense fallback={<div className="sec-loading-placeholder">Loading section...</div>}>
        {effectiveTab === 'password' && <ChangePasswordSection />}
        {effectiveTab === 'mfa' && (
          <>
            <MfaSetupSection />
            {isSuperAdmin && <OrganizationMfaSection />}
          </>
        )}
        {effectiveTab === 'devices' && isSuperAdmin && (
          <DevicesSection
            onTotalChange={setDevicesHeaderTotal}
            onRequestLockDevice={(deviceId) => {
              setPreselectedLockDeviceId(deviceId);
              setActiveTab('locked-accounts');
              setShowLockAccountModal(true);
            }}
          />
        )}
        {effectiveTab === 'audit' && isSuperAdmin && (
          <div>
            <div className="utm-subtabs" role="tablist" aria-label="Audit Log Views">
              <button
                type="button"
                role="tab"
                aria-selected={auditSubTab === 'trace-map'}
                className={`utm-subtab-btn${auditSubTab === 'trace-map' ? ' active' : ''}`}
                onClick={() => setAuditSubTab('trace-map')}
              >
                <Activity size={14} /> User Trace Map
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={auditSubTab === 'auth-logs'}
                className={`utm-subtab-btn${auditSubTab === 'auth-logs' ? ' active' : ''}`}
                onClick={() => setAuditSubTab('auth-logs')}
              >
                <Shield size={14} /> Auth Audit Log
              </button>
            </div>
            {auditSubTab === 'trace-map' ? (
              <UserTraceMapPanel />
            ) : (
              <AuditLogSection />
            )}
          </div>
        )}
        {effectiveTab === 'alerts' && isSuperAdmin && <SecurityAlertsSection />}
        {effectiveTab === 'ip-policy' && isSuperAdmin && (
          <IpPolicySection
            showAddModal={showAddIpModal}
            onCloseAddModal={() => setShowAddIpModal(false)}
          />
        )}
        {effectiveTab === 'pw-policy' && isSuperAdmin && <PasswordPolicySection />}
        {effectiveTab === 'locked-accounts' && isSuperAdmin && (
          <LockedAccountsSection
            showLockModal={showLockAccountModal}
            preselectedDeviceId={preselectedLockDeviceId}
            onCloseLockModal={() => {
              setShowLockAccountModal(false);
              setPreselectedLockDeviceId(null);
            }}
          />
        )}
        </Suspense>
      </div>
    </div>
  );
}

