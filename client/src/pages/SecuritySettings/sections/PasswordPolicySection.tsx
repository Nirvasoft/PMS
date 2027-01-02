import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { useGetPasswordRequirementsQuery, useGetPasswordPolicyQuery, useUpdatePasswordPolicyMutation } from '../../../store/api/authApi';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { extractError, ToggleSwitch } from '../securityHelpers';

/* ─── Tab 7: Password & Session Policy (Admin Only) ──────────── */

interface PasswordPolicyFormState {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  maxAgeDays: number;
  historyCount: number;
  maxFailedAttempts: number;
  lockoutDurationMins: number;
  sessionTimeoutMins: number;
  maxConcurrentDevices: number;
  mfaRequired: boolean;
}

const STANDARD_POLICY_PRESET: PasswordPolicyFormState = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  maxAgeDays: 90,
  historyCount: 5,
  maxFailedAttempts: 5,
  lockoutDurationMins: 30,
  sessionTimeoutMins: 480,
  maxConcurrentDevices: 0,
  mfaRequired: false,
};

const STRICT_POLICY_PRESET: PasswordPolicyFormState = {
  minLength: 12,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  maxAgeDays: 60,
  historyCount: 10,
  maxFailedAttempts: 3,
  lockoutDurationMins: 60,
  sessionTimeoutMins: 60,
  maxConcurrentDevices: 2,
  mfaRequired: true,
};

const MAX_DEVICES_OPTIONS = [
  { label: 'Unlimited', count: 0 },
  { label: '1 device', count: 1 },
  { label: '2 devices', count: 2 },
  { label: '3 devices', count: 3 },
  { label: '5 devices', count: 5 },
  { label: '10 devices', count: 10 },
];

const SESSION_TIMEOUT_OPTIONS = [
  { label: '1 minute', mins: 1 },
  { label: '5 minutes', mins: 5 },
  { label: '10 minutes', mins: 10 },
  { label: '15 minutes', mins: 15 },
  { label: '30 minutes', mins: 30 },
  { label: '1 hour', mins: 60 },
  { label: '2 hours', mins: 120 },
  { label: '4 hours', mins: 240 },
  { label: '8 hours', mins: 480 },
  { label: '12 hours', mins: 720 },
  { label: '24 hours', mins: 1440 },
];

function policiesEqual(a: PasswordPolicyFormState, b: PasswordPolicyFormState): boolean {
  return (
    a.minLength === b.minLength &&
    a.requireUppercase === b.requireUppercase &&
    a.requireLowercase === b.requireLowercase &&
    a.requireNumber === b.requireNumber &&
    a.requireSpecial === b.requireSpecial &&
    a.maxAgeDays === b.maxAgeDays &&
    a.historyCount === b.historyCount &&
    a.maxFailedAttempts === b.maxFailedAttempts &&
    a.lockoutDurationMins === b.lockoutDurationMins &&
    a.sessionTimeoutMins === b.sessionTimeoutMins &&
    a.maxConcurrentDevices === b.maxConcurrentDevices &&
    a.mfaRequired === b.mfaRequired
  );
}

function formatTimeoutLabel(mins: number): string {
  const preset = SESSION_TIMEOUT_OPTIONS.find((o) => o.mins === mins);
  if (preset) return preset.label;
  if (mins === 1) return '1 minute';
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60} ${mins === 60 ? 'hour' : 'hours'}`;
  return `${mins} minutes`;
}

function mapPolicyToForm(policy: Record<string, unknown>): PasswordPolicyFormState {
  return {
    minLength: Number(policy.minLength ?? 8),
    requireUppercase: Boolean(policy.requireUppercase ?? true),
    requireLowercase: Boolean(policy.requireLowercase ?? true),
    requireNumber: Boolean(policy.requireNumber ?? policy.requireNumbers ?? true),
    requireSpecial: Boolean(policy.requireSpecial ?? true),
    maxAgeDays: Number(policy.maxAgeDays ?? 90),
    historyCount: Number(policy.historyCount ?? policy.preventReuse ?? 5),
    maxFailedAttempts: Number(policy.maxFailedAttempts ?? policy.lockoutThreshold ?? 5),
    lockoutDurationMins: Number(policy.lockoutDurationMins ?? policy.lockoutDurationMinutes ?? 30),
    sessionTimeoutMins: Number(policy.sessionTimeoutMins ?? 480),
    maxConcurrentDevices: Number(policy.maxConcurrentDevices ?? 0),
    mfaRequired: Boolean(policy.mfaRequired ?? false),
  };
}

export default function PasswordPolicySection({ readOnly = false }: { readOnly?: boolean }) {
  const { data: adminPolicyData, isLoading: adminLoading } = useGetPasswordPolicyQuery(undefined, {
    skip: readOnly,
  });
  const { data: reqPolicyData, isLoading: reqLoading } = useGetPasswordRequirementsQuery(undefined, {
    skip: !readOnly,
  });
  const isLoading = readOnly ? reqLoading : adminLoading;
  const rawPolicy = readOnly
    ? (reqPolicyData?.data as unknown as Record<string, unknown> | undefined)
    : (adminPolicyData?.data ?? undefined);

  const [updatePolicy, { isLoading: saving }] = useUpdatePasswordPolicyMutation();
  const [form, setForm] = useState<PasswordPolicyFormState>(STANDARD_POLICY_PRESET);
  const [savedSnapshot, setSavedSnapshot] = useState<PasswordPolicyFormState>(STANDARD_POLICY_PRESET);

  useEffect(() => {
    if (rawPolicy) {
      const mapped = mapPolicyToForm(rawPolicy);
      setForm(mapped);
      setSavedSnapshot(mapped);
    }
  }, [rawPolicy]);

  const isDirty = !readOnly && !policiesEqual(form, savedSnapshot);
  const activePreset: 'standard' | 'strict' | 'custom' = policiesEqual(form, STANDARD_POLICY_PRESET)
    ? 'standard'
    : policiesEqual(form, STRICT_POLICY_PRESET)
      ? 'strict'
      : 'custom';

  const hasCustomTimeout = !SESSION_TIMEOUT_OPTIONS.some((o) => o.mins === form.sessionTimeoutMins);
  const hasCustomDeviceLimit = !MAX_DEVICES_OPTIONS.some((o) => o.count === form.maxConcurrentDevices);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    try {
      await updatePolicy(form as unknown as Record<string, unknown>).unwrap();
      setSavedSnapshot(form);
      toast.success('Security policy updated');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to save password policy'));
    }
  };

  if (isLoading) return <TableSkeleton columns={3} rows={6} />;

  return (
    <form onSubmit={handleSave}>
      {!readOnly && (
        <div className="sec-policy-topbar">
          <div className="sec-policy-presets">
            <span className="sec-policy-presets-label">Preset:</span>
            <button
              type="button"
              className={`sec-preset-pill${activePreset === 'standard' ? ' is-active' : ''}`}
              onClick={() => setForm(STANDARD_POLICY_PRESET)}
            >
              Standard
            </button>
            <button
              type="button"
              className={`sec-preset-pill${activePreset === 'strict' ? ' is-active' : ''}`}
              onClick={() => setForm(STRICT_POLICY_PRESET)}
            >
              Strict
            </button>
            {activePreset === 'custom' && (
              <span className="sec-preset-pill is-active" style={{ cursor: 'default' }}>
                Custom
              </span>
            )}
          </div>

          <div className="sec-panel-actions">
            {isDirty && (
              <button type="button" className="btn" onClick={() => setForm(savedSnapshot)} disabled={saving}>
                Reset
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={saving || !isDirty}>
              {saving ? 'Saving...' : 'Save Policy'}
            </button>
          </div>
        </div>
      )}

      <div className="sec-policy-grid">
        {/* Card 1: Password Strength & Expiry */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Password Strength &amp; Expiry</h3>
          <p className="sec-policy-card-sub">Set minimum length, rotation schedule, and password history.</p>

          <div className="sec-policy-fields-3">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Min Length</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={6}
                  max={128}
                  disabled={readOnly}
                  value={form.minLength}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      minLength: Math.max(6, Math.min(128, Number(e.target.value) || 6)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">chars</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Max Age</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={0}
                  max={365}
                  disabled={readOnly}
                  value={form.maxAgeDays}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      maxAgeDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">{form.maxAgeDays === 0 ? 'never' : 'days'}</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Prevent Reuse</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={0}
                  max={24}
                  disabled={readOnly}
                  value={form.historyCount}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      historyCount: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">{form.historyCount === 0 ? 'off' : 'last'}</span>
              </div>
            </div>
          </div>

          <p className="sec-policy-note">
            Set Max Age or Prevent Reuse to <strong>0</strong> to disable expiration or history checks.
          </p>
        </div>

        {/* Card 2: Character Requirements */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Character Requirements</h3>
          <p className="sec-policy-card-sub">Required character classes for every new password.</p>

          <div className="sec-switch-list">
            {(
              [
                ['requireUppercase', 'Uppercase letters (A–Z)'],
                ['requireLowercase', 'Lowercase letters (a–z)'],
                ['requireNumber', 'Numbers (0–9)'],
                ['requireSpecial', 'Special characters (!@#$%^&*)'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="sec-switch-row">
                <span className="sec-switch-row-label">{label}</span>
                <ToggleSwitch
                  checked={form[key]}
                  disabled={readOnly}
                  onChange={(next) => setForm((prev) => ({ ...prev, [key]: next }))}
                  ariaLabel={`Require ${label}`}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Card 3: Account Lockout */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Account Lockout</h3>
          <p className="sec-policy-card-sub">Protect accounts from repeated brute-force login attempts.</p>

          <div className="sec-policy-fields-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Failed Attempts</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={1}
                  max={20}
                  disabled={readOnly}
                  value={form.maxFailedAttempts}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      maxFailedAttempts: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">tries</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Lockout Duration</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={1}
                  max={1440}
                  disabled={readOnly}
                  value={form.lockoutDurationMins}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      lockoutDurationMins: Math.max(1, Math.min(1440, Number(e.target.value) || 1)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">min</span>
              </div>
            </div>
          </div>

          <p className="sec-policy-note">
            Accounts lock for <strong>{form.lockoutDurationMins} min</strong> after{' '}
            <strong>{form.maxFailedAttempts}</strong> consecutive failed attempts.
          </p>
        </div>

        {/* Card 4: Session & MFA */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Session &amp; MFA</h3>
          <p className="sec-policy-card-sub">Idle timeout, concurrent device cap, and 2FA enforcement.</p>

          <div className="sec-policy-fields-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Idle Session Timeout</label>
              <select
                className="input-full"
                aria-label="Idle session timeout"
                disabled={readOnly}
                value={form.sessionTimeoutMins}
                onChange={(e) => setForm((prev) => ({ ...prev, sessionTimeoutMins: Number(e.target.value) }))}
              >
                {hasCustomTimeout && (
                  <option value={form.sessionTimeoutMins}>
                    {formatTimeoutLabel(form.sessionTimeoutMins)} (Custom)
                  </option>
                )}
                {SESSION_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.mins} value={opt.mins}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Max Active Devices</label>
              <select
                className="input-full"
                aria-label="Max active devices per user"
                disabled={readOnly}
                value={form.maxConcurrentDevices}
                onChange={(e) => setForm((prev) => ({ ...prev, maxConcurrentDevices: Number(e.target.value) }))}
              >
                {hasCustomDeviceLimit && (
                  <option value={form.maxConcurrentDevices}>
                    {form.maxConcurrentDevices} devices (Custom)
                  </option>
                )}
                {MAX_DEVICES_OPTIONS.map((opt) => (
                  <option key={opt.count} value={opt.count}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="sec-policy-note">
            {form.maxConcurrentDevices > 0
              ? `Blocks new device sign-ins for non-Super Admin users once they reach ${form.maxConcurrentDevices} active device${form.maxConcurrentDevices === 1 ? '' : 's'} (Super Admin is unlimited).`
              : 'Users can stay signed in on unlimited devices simultaneously.'}
          </p>

          <div className="sec-policy-divider" />

          <div className="sec-switch-row" style={{ paddingTop: 0, paddingBottom: 0 }}>
            <div>
              <div className="sec-switch-row-label">Enforce Two-Factor Authentication</div>
              <div className="sec-switch-row-hint">
                Require all organization users to set up TOTP 2FA.
              </div>
            </div>
            <ToggleSwitch
              checked={form.mfaRequired}
              disabled={readOnly}
              onChange={(next) => setForm((prev) => ({ ...prev, mfaRequired: next }))}
              ariaLabel="Enforce two-factor authentication"
            />
          </div>
        </div>
      </div>
    </form>
  );
}

