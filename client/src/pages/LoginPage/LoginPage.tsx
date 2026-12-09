import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useLoginMutation, useLazyGetSsoProvidersQuery } from '../../store/api/authApi';
import { useAppSelector } from '../../store';
import { Eye, EyeOff, Building2, Lock, Mail, AlertTriangle, Loader2, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout from '../../components/AuthLayout';
import { getDefaultRoute } from '../../utils/defaultRoute';

const REMEMBERED_LOGIN_KEY = 'pms-remembered-login';

function loadRememberedLogin(): { email: string; companyCode: string; rememberMe: boolean } {
  try {
    const raw = localStorage.getItem(REMEMBERED_LOGIN_KEY);
    if (!raw) return { email: '', companyCode: '', rememberMe: false };
    const parsed = JSON.parse(raw) as { email?: string; companyCode?: string };
    const email = typeof parsed?.email === 'string' ? parsed.email.trim() : '';
    const companyCode = typeof parsed?.companyCode === 'string'
      ? parsed.companyCode.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      : '';
    if (email || companyCode) {
      return { email, companyCode, rememberMe: true };
    }
  } catch {
    // Ignore storage read/parse failures
  }
  return { email: '', companyCode: '', rememberMe: false };
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [login, { isLoading, error }] = useLoginMutation();
  const [fetchSsoProviders] = useLazyGetSsoProvidersQuery();
  const { mfaPending } = useAppSelector((s) => s.auth);

  const initialRemembered = useRef(loadRememberedLogin()).current;
  const [companyCode, setCompanyCode] = useState(initialRemembered.companyCode);
  const [email, setEmail] = useState(initialRemembered.email);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(initialRemembered.rememberMe);
  const [ssoProviders, setSsoProviders] = useState<{ id: string; name: string; provider: string; companyId: string }[]>([]);
  const [lockoutUntil, setLockoutUntil] = useState<Date | null>(null);
  const [lockoutDisplay, setLockoutDisplay] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; companyCode?: string }>({});
  const [authFailed, setAuthFailed] = useState(false);
  const latestCodeRef = useRef(initialRemembered.companyCode);
  const ssoError = searchParams.get('sso_error');

  // If a remembered company code was loaded, silently fetch its SSO providers
  useEffect(() => {
    const savedCode = initialRemembered.companyCode;
    if (savedCode.length < 2) return;
    let active = true;
    fetchSsoProviders(savedCode)
      .unwrap()
      .then((ssoResult) => {
        if (active && latestCodeRef.current === savedCode) {
          setSsoProviders(ssoResult.data || []);
        }
      })
      .catch(() => {
        if (active && latestCodeRef.current === savedCode) {
          setSsoProviders([]);
        }
      });
    return () => { active = false; };
  }, [fetchSsoProviders, initialRemembered.companyCode]);

  // Update company code without live validation; only fetch SSO providers silently
  const handleCompanyCodeChange = useCallback(async (value: string) => {
    const code = value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    latestCodeRef.current = code;
    setCompanyCode(code);
    setAuthFailed(false);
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
    if (!trimmedCode) {
      nextErrors.companyCode = 'Code is required';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    try {
      const result = await login({ companyCode: trimmedCode, email: trimmedEmail, password, rememberMe }).unwrap();
      try {
        if (rememberMe) {
          localStorage.setItem(
            REMEMBERED_LOGIN_KEY,
            JSON.stringify({ email: trimmedEmail, companyCode: trimmedCode }),
          );
        } else {
          localStorage.removeItem(REMEMBERED_LOGIN_KEY);
        }
      } catch {
        // Ignore storage write failures (e.g. private mode quota)
      }
      if (!mfaPending) {
        toast.success('Welcome back!');
        const user = 'user' in result.data ? result.data.user : undefined;
        navigate(getDefaultRoute(user?.permissions ?? [], user?.roles ?? []));
      }
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: Array<{ message: string; code: string; meta?: { unlockAt: string } }> } };
      const errData = apiErr?.data?.errors?.[0];
      if (errData?.code === 'ACCOUNT_LOCKED' && errData.meta?.unlockAt) {
        setLockoutUntil(new Date(errData.meta.unlockAt));
      } else {
        setAuthFailed(true);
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

  // Redirect to MFA page if needed
  if (mfaPending) {
    navigate('/login/mfa');
    return null;
  }

  const apiError = (error as { data?: { errors?: Array<{ message: string }> } })?.data?.errors?.[0]?.message;
  const isLockedOut = !!lockoutUntil;
  const canSubmit = !isLoading && !isLockedOut;

  return (
    <AuthLayout title="Sign In" subtitle="Sign in to Property Management System">

        {apiError && !isLockedOut && (
          <div className="alert alert-error">
            <AlertTriangle size={18} />
            <span>{apiError}</span>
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
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }}
                placeholder="admin@acmeproperty.com"
                autoComplete="email"
                autoFocus={!initialRemembered.email}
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
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
                autoFocus={Boolean(initialRemembered.email)}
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
