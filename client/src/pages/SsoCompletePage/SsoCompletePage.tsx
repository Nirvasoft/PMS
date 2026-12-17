import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch } from '../../store';
import { setCredentials } from '../../store/slices/authSlice';
import { Loader2, AlertTriangle, CheckCircle } from 'lucide-react';
import AuthLayout from '../../components/AuthLayout';
import { getDefaultRoute } from '../../utils/defaultRoute';

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  const jsonText = new TextDecoder().decode(bytes);
  return JSON.parse(jsonText) as Record<string, unknown>;
}

/**
 * SSO Complete Page — handles the IdP redirect callback.
 *
 * The backend redirects to: /sso/complete#token={accessToken}&new={isNewUser}
 * This page extracts the token, decodes it, stores auth state, and redirects to dashboard.
 */
export default function SsoCompletePage() {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'processing' | 'success' | 'error'>('processing');
  const [redirectTo, setRedirectTo] = useState<string | null>(null);
  const processedRef = useRef(false);

  useEffect(() => {
    if (processedRef.current) return;
    processedRef.current = true;

    try {
      // Extract token from URL hash fragment: #token=xxx&new=true
      const hash = window.location.hash.substring(1);
      const params = new URLSearchParams(hash);
      const accessToken = params.get('token');
      const isNewUser = params.get('new') === 'true';

      if (!accessToken) {
        setError('No authentication token received from identity provider.');
        setStatus('error');
        return;
      }

      // Decode the Base64URL JWT payload (not verification — just reading claims)
      const payloadSegment = accessToken.split('.')[1];
      if (!payloadSegment) {
        setError('Invalid token format received.');
        setStatus('error');
        return;
      }

      const payload = decodeBase64UrlJson(payloadSegment);
      const roles: string[] = Array.isArray(payload.roles) ? (payload.roles as string[]) : [];
      const permissions: string[] = Array.isArray(payload.permissions) ? (payload.permissions as string[]) : [];
      const exp = typeof payload.exp === 'number' ? payload.exp : undefined;

      // Store credentials in Redux
      dispatch(setCredentials({
        user: {
          id: String(payload.sub || ''),
          email: String(payload.email || ''),
          companyId: String(payload.companyId || ''),
          roles,
          permissions,
          mustChangePassword: false,
        },
        accessToken,
        expiresIn: exp ? (exp - Math.floor(Date.now() / 1000)) : 900,
      }));

      // Clean the URL hash (security — don't leave tokens in browser history)
      window.history.replaceState(null, '', '/sso/complete');

      setStatus('success');
      setRedirectTo(isNewUser ? '/settings/profile' : getDefaultRoute(permissions, roles));
    } catch (err) {
      console.error('SSO token processing failed:', err);
      setError('Failed to process authentication response. Please try logging in again.');
      setStatus('error');
    }
  }, [dispatch]);

  useEffect(() => {
    if (!redirectTo) return;
    const timerId = window.setTimeout(() => {
      navigate(redirectTo, { replace: true });
    }, 1500);
    return () => window.clearTimeout(timerId);
  }, [redirectTo, navigate]);

  return (
    <AuthLayout>
      <div className="auth-header auth-header--login" style={{ marginBottom: 0 }}>
        {status === 'processing' && (
          <>
            <Loader2 size={44} className="spin" style={{ color: 'var(--primary)', marginBottom: 16 }} />
            <h1>Completing Sign In</h1>
            <p className="auth-subtitle">Verifying your identity provider credentials...</p>
          </>
        )}

        {status === 'success' && (
          <>
            <CheckCircle size={44} style={{ color: 'var(--success)', marginBottom: 16 }} />
            <h1>Welcome!</h1>
            <p className="auth-subtitle">Sign in successful. Redirecting to your dashboard...</p>
          </>
        )}

        {status === 'error' && (
          <>
            <AlertTriangle size={44} style={{ color: 'var(--danger)', marginBottom: 16 }} />
            <h1>Sign In Failed</h1>
            <div className="alert alert-error" style={{ marginTop: 16 }}>
              <AlertTriangle size={16} /> {error}
            </div>
            <button
              className="btn btn-primary btn-block"
              onClick={() => navigate('/login', { replace: true })}
              style={{ marginTop: 20 }}
            >
              Back to Sign In
            </button>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
