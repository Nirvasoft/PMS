import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useLoginMutation, useLazyGetSsoProvidersQuery } from '../../store/api/authApi';
import { useAppSelector } from '../../store';
import { Eye, EyeOff, Building2, Lock, Mail, AlertTriangle, Loader2, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout from '../../components/AuthLayout';
import { getDefaultRoute } from '../../utils/defaultRoute';
import { getDeviceFingerprint, getDeviceName } from '../../utils/deviceFingerprint';
import { detectAutomationSignals } from '../../utils/automationDetector';
import { isStandalonePwa } from '../../utils/portalPush';
import { PORTAL_PREFILL_CODE_KEY, PORTAL_PREFILL_EMAIL_KEY } from '../PortalPage/PortalInstallPage';

interface LoginApiError {
  status?: number | string;
  originalStatus?: number;
  data?: {
    errors?: Array<{ message?: string; code?: string; meta?: { unlockAt?: string } }>;
    message?: string;
    error?: string;
  } | string;
  error?: string;
  message?: string;
}

function parseLoginError(err: unknown): {
  message: string;
  code?: string;
  unlockAt?: string;
  isCredentialError: boolean;
} {
  const apiErr = (err ?? {}) as LoginApiError;
  const httpStatus =
    typeof apiErr.status === 'number'
      ? apiErr.status
      : typeof apiErr.originalStatus === 'number'
        ? apiErr.originalStatus
        : undefined;

  const dataObj = apiErr.data && typeof apiErr.data === 'object' ? apiErr.data : undefined;
  const firstErr = dataObj?.errors?.[0];
  const code = firstErr?.code;
  const unlockAt = firstErr?.meta?.unlockAt;

  if (firstErr?.message) {
    const isCredentialError =
      httpStatus === 400 ||
      httpStatus === 401 ||
      code === 'INVALID_CREDENTIALS' ||
      code === 'VALIDATION_ERROR';
    return { message: firstErr.message, code, unlockAt, isCredentialError };
  }

  if (dataObj?.message) {
    return {
      message: dataObj.message,
      code,
      isCredentialError: httpStatus === 400 || httpStatus === 401,
    };
  }

  if (dataObj?.error) {
    return {
      message: dataObj.error,
      code,
      isCredentialError: httpStatus === 400 || httpStatus === 401,
    };
  }

  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    return {
      message: `Server is temporarily unavailable (${httpStatus}). Please try again in a few moments.`,
      isCredentialError: false,
    };
  }

  if (httpStatus === 429) {
    return {
      message: 'Too many login attempts. Please wait a moment and try again.',
      isCredentialError: false,
    };
  }

  if (httpStatus && httpStatus >= 500) {
    return {
      message: `Server error (${httpStatus}). Please try again shortly.`,
      isCredentialError: false,
    };
  }

  if (apiErr.status === 'FETCH_ERROR' || apiErr.status === 'TIMEOUT_ERROR') {
    return {
      message: 'Unable to reach the server. Please check your connection and try again.',
      isCredentialError: false,
    };
  }

  return {
    message: 'Unable to sign in right now. Please try again.',
    isCredentialError: false,
  };
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [login, { isLoading }] = useLoginMutation();
  const [fetchSsoProviders] = useLazyGetSsoProvidersQuery();
  const { mfaPending } = useAppSelector((s) => s.auth);

  const initialCode = (() => {
    const fromUrl = (searchParams.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (fromUrl) return fromUrl;
    try {
      return (localStorage.getItem(PORTAL_PREFILL_CODE_KEY) || '').trim().toUpperCase();
    } catch {
      return '';
    }
  })();
  const initialEmail = (() => {
    const fromUrl = (searchParams.get('email') || '').trim();
    if (fromUrl) return fromUrl;
    try {
      return (localStorage.getItem(PORTAL_PREFILL_EMAIL_KEY) || '').trim();
    } catch {
      return '';
    }
  })();

  const isPortalContext =
    isStandalonePwa() ||
    searchParams.get('portal') === '1' ||
    Boolean(searchParams.get('email') && searchParams.get('code'));
  const [forceShowCode, setForceShowCode] = useState(false);
  const hideCompanyCodeField = isPortalContext && !forceShowCode;

  const [companyCode, setCompanyCode] = useState(initialCode);
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(Boolean(isPortalContext || initialCode || initialEmail));
  const [ssoProviders, setSsoProviders] = useState<{ id: string; name: string; provider: string; companyId: string }[]>([]);
  const [lockoutUntil, setLockoutUntil] = useState<Date | null>(null);
  const [lockoutDisplay, setLockoutDisplay] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; companyCode?: string }>({});
  const [authFailed, setAuthFailed] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const latestCodeRef = useRef('');
  const ssoError = searchParams.get('sso_error');

  // Update company code without live validation; only fetch SSO providers silently
  const handleCompanyCodeChange = useCallback(async (value: string) => {
    const code = value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    latestCodeRef.current = code;
    setCompanyCode(code);
    setAuthFailed(false);
    setSubmitError('');
    setFieldErrors((prev) => (prev.companyCode ? { ...prev, companyCode: undefined } : prev));
    setSsoProviders([]);

    if (code.length >= 2) {
      try {
        const ssoResult = await fetchSsoProviders(code).unwrap();
        if (latestCodeRef.current === code) {
          setSsoProviders(ssoResult.data || []);
        }
      } catch {
        if (latestCodeRef.current === code) {
          setSsoProviders([]);
        }
      }
    }
  }, [fetchSsoProviders]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthFailed(false);
    setSubmitError('');

    const nextErrors: { email?: string; password?: string; companyCode?: string } = {};
    const trimmedEmail = email.trim();
    const trimmedCode = companyCode.trim();

    if (!trimmedEmail) {
      nextErrors.email = 'Email address is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = 'Please enter a valid email address';
    }
    if (!password) {
      nextErrors.password = 'Password is required';
    }
    if (!hideCompanyCodeField && !trimmedCode) {
      nextErrors.companyCode = 'Code is required';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    try {
      const autoSignals = detectAutomationSignals();
      const result = await login({
        companyCode: trimmedCode,
        email: trimmedEmail,
        password,
        rememberMe,
        deviceFingerprint: getDeviceFingerprint(),
        deviceName: getDeviceName(),
        ...(autoSignals.length > 0 ? { automationSignals: autoSignals } : {}),
      }).unwrap();
      if ('mfaRequired' in result.data && result.data.mfaRequired) {
        navigate('/login/mfa', { replace: true });
        return;
      }
      toast.success('Welcome back!');
      const user = 'user' in result.data ? result.data.user : undefined;
      navigate(getDefaultRoute(user?.permissions ?? [], user?.roles ?? []));
    } catch (err: unknown) {
      const parsed = parseLoginError(err);
      if (parsed.code === 'COMPANY_CODE_REQUIRED') {
        setForceShowCode(true);
        setSubmitError(parsed.message);
      } else if (parsed.code === 'ACCOUNT_LOCKED' && parsed.unlockAt) {
        setLockoutUntil(new Date(parsed.unlockAt));
      } else {
        setSubmitError(parsed.message);
        setAuthFailed(parsed.isCredentialError);
      }
    }
  };

  // Live countdown timer for account lockout
  useEffect(() => {
    if (!lockoutUntil) {
      setLockoutDisplay('');
      return;
    }

    const tick = () => {
      const remaining = lockoutUntil.getTime() - Date.now();
      if (remaining <= 0) {
        setLockoutUntil(null);
        setLockoutDisplay('');
        return;
      }
      const mins = Math.floor(remaining / 60000);
      const secs = Math.floor((remaining % 60000) / 1000);
      setLockoutDisplay(`${mins}:${secs.toString().padStart(2, '0')}`);
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [lockoutUntil]);

  // Redirect to MFA page if already pending
  useEffect(() => {
    if (mfaPending) {
      navigate('/login/mfa', { replace: true });
    }
  }, [mfaPending, navigate]);

  if (mfaPending) {
    return null;
  }

  const isLockedOut = !!lockoutUntil;
  const canSubmit = !isLoading && !isLockedOut;

  return (
    <AuthLayout title="Sign In" subtitle="Sign in to Property Management System">

        {submitError && !isLockedOut && (
          <div className="alert alert-error">
            <AlertTriangle size={18} />
            <span>{submitError}</span>
          </div>
        )}

        {isLockedOut && (
          <div className="lockout-banner">
            <div className="lockout-icon">
              <Lock size={24} />
            </div>
            <div className="lockout-info">
              <strong>Account Temporarily Locked</strong>
              <p>Too many failed login attempts. Please try again in:</p>
            </div>
            <div className="lockout-timer">{lockoutDisplay}</div>
          </div>
        )}

        {ssoError && (
          <div className="alert alert-error">
            <AlertTriangle size={18} />
            <span>SSO sign in failed: {decodeURIComponent(ssoError)}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form" noValidate>
          <div className="form-group">
            <label htmlFor="email">Email Address</label>
            <div className="input-with-icon">
              <Mail size={18} className="input-icon" />
              <input
                id="email"
                type="email"
                className={fieldErrors.email || authFailed ? 'input-error' : undefined}
                aria-invalid={!!(fieldErrors.email || authFailed)}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setAuthFailed(false);
                  setSubmitError('');
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }}
                placeholder="admin@acmeproperty.com"
                autoComplete="email"
                autoFocus
              />
            </div>
            {fieldErrors.email && <span className="field-error-text">{fieldErrors.email}</span>}
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <div className="input-with-icon">
              <Lock size={18} className="input-icon" />
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                className={fieldErrors.password || authFailed ? 'input-error' : undefined}
                aria-invalid={!!(fieldErrors.password || authFailed)}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setAuthFailed(false);
                  setSubmitError('');
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowPassword(!showPassword)}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {fieldErrors.password && <span className="field-error-text">{fieldErrors.password}</span>}
          </div>

          {!hideCompanyCodeField && (
            <div className="form-group">
              <label htmlFor="companyCode">Code</label>
              <div className="input-with-icon">
                <Building2 size={18} className="input-icon" />
                <input
                  id="companyCode"
                  type="text"
                  className={fieldErrors.companyCode || authFailed ? 'input-error' : undefined}
                  aria-invalid={!!(fieldErrors.companyCode || authFailed)}
                  value={companyCode}
                  onChange={(e) => handleCompanyCodeChange(e.target.value)}
                  placeholder="Enter code"
                  autoComplete="organization"
                  maxLength={20}
                  style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}
                />
              </div>
              {fieldErrors.companyCode && <span className="field-error-text">{fieldErrors.companyCode}</span>}
            </div>
          )}

          <div className="form-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>Remember me</span>
            </label>
            <Link to="/forgot-password" className="link-subtle">
              Forgot password?
            </Link>
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit}>
            {isLoading ? (
              <>
                <Loader2 size={18} className="spin" /> Signing in...
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        {/* SSO Sign-In Buttons */}
        {ssoProviders.length > 0 && (
          <div className="sso-section">
            <div className="sso-divider">
              <span>or sign in with</span>
            </div>
            <div className="sso-buttons">
              {ssoProviders.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn btn-outline btn-block sso-btn"
                  onClick={() => {
                    window.location.href = `/api/v1/auth/sso/initiate?provider=${encodeURIComponent(p.provider)}&companyId=${encodeURIComponent(p.companyId)}`;
                  }}
                >
                  <SsoProviderIcon provider={p.provider} />
                  {p.name}
                  <ExternalLink size={14} style={{ marginLeft: 'auto', opacity: 0.5 }} />
                </button>
              ))}
            </div>
          </div>
        )}
    </AuthLayout>
  );
}

/** Maps SSO provider types to branded icons/labels */
function SsoProviderIcon({ provider }: { provider: string }) {
  const icons: Record<string, string> = {
    azure_ad: '🔷',
    google: '🔴',
    okta: '🟡',
    oidc: '🔑',
  };
  return <span style={{ fontSize: 18, marginRight: 8 }}>{icons[provider] || '🔐'}</span>;
}
