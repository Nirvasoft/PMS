import { fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query';
import toast from 'react-hot-toast';
import type { RootState } from '../index';
import { setCredentials, clearAuth, setSessionLocked } from '../slices/authSlice';
import { getDeviceFingerprint, getDeviceName } from '../../utils/deviceFingerprint';
import { waitForSessionUnlock } from '../../utils/sessionLockGate';

/**
 * Base fetch query with auth headers.
 */
const rawBaseQuery = fetchBaseQuery({
  baseUrl: '/api/v1',
  credentials: 'include',
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Requested-With', 'XMLHttpRequest');
    return headers;
  },
});

/**
 * Mutex to prevent multiple simultaneous refresh attempts.
 */
let isRefreshing = false;
let refreshPromise: Promise<boolean> | null = null;
let lastIpBlockedToastAt = 0;

function extractIpBlockedMessage(error: FetchBaseQueryError | undefined): string | null {
  if (!error || error.status !== 403 || !error.data || typeof error.data !== 'object') return null;
  const first = (error.data as { errors?: Array<{ code?: string; message?: string }> }).errors?.[0];
  if (first?.code === 'IP_BLOCKED') {
    return first.message || 'Access from your IP address is not allowed';
  }
  return null;
}

function handleIpBlockedLogout(dispatch: (action: ReturnType<typeof clearAuth>) => unknown, message: string): void {
  const now = Date.now();
  if (now - lastIpBlockedToastAt > 3000) {
    lastIpBlockedToastAt = now;
    toast.error(message, { id: 'ip-blocked-logout', duration: 6000 });
  }
  dispatch(clearAuth());
}

function isSessionLockedError(error: FetchBaseQueryError | undefined): boolean {
  if (!error || error.status !== 423 || !error.data || typeof error.data !== 'object') return false;
  const first = (error.data as { errors?: Array<{ code?: string }> }).errors?.[0];
  return first?.code === 'SESSION_LOCKED';
}

const SESSION_ENDED_ERROR: FetchBaseQueryError = { status: 'CUSTOM_ERROR', error: 'Session ended' };

/**
 * Wraps the base query with automatic token refresh on 401 responses.
 * When a 401 is received:
 *   1. Calls POST /auth/refresh (using httpOnly cookie)
 *   2. If successful, stores new access token + user in Redux
 *   3. Retries the original request with new token
 *   4. If refresh fails, clears auth state → user redirected to login
 */
export const baseQueryWithReauth: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  const url = typeof args === 'string' ? args : args.url;
  // Endpoints that must keep working while the idle Locked screen is shown
  const isLockExempt = /\/auth\/(session\/|logout|refresh|login|mfa\/verify)/.test(url);

  // Hold requests while the session is screen-locked; resume after unlock
  if (!isLockExempt && (api.getState() as RootState).auth.sessionLocked) {
    await waitForSessionUnlock();
    if (!(api.getState() as RootState).auth.accessToken) {
      return { error: SESSION_ENDED_ERROR };
    }
  }

  let result = await rawBaseQuery(args, api, extraOptions);

  // Server reports the session is locked (e.g. locked from another tab) — show Locked screen, wait, retry
  if (!isLockExempt && isSessionLockedError(result.error)) {
    api.dispatch(setSessionLocked(true));
    await waitForSessionUnlock();
    if (!(api.getState() as RootState).auth.accessToken) {
      return { error: SESSION_ENDED_ERROR };
    }
    result = await rawBaseQuery(args, api, extraOptions);
  }

  // For these endpoints a 401 means "wrong credentials/code", not "session expired" —
  // triggering the refresh+clearAuth dance below would reset the API cache mid-request
  // (see resetApiCachesOnLogout in store/index.ts) and abort this very request, so the
  // caller only ever sees an AbortError instead of the real error message.
  const isCredentialEndpoint = /\/auth\/(login|mfa\/verify|refresh)(\?|$)/.test(url);

  // Immediately sign out authenticated sessions if their IP has been blocked by policy
  if (result.error && !isCredentialEndpoint) {
    const ipBlockedMsg = extractIpBlockedMessage(result.error);
    if (ipBlockedMsg) {
      handleIpBlockedLogout(api.dispatch, ipBlockedMsg);
      return result;
    }
  }

  if (result.error && result.error.status === 401 && !isCredentialEndpoint) {
    // Prevent multiple refresh calls
    if (!isRefreshing) {
      isRefreshing = true;
      refreshPromise = (async () => {
        try {
          const refreshResult = await rawBaseQuery(
            {
              url: '/auth/refresh',
              method: 'POST',
              body: {
                deviceFingerprint: getDeviceFingerprint(),
                deviceName: getDeviceName(),
              },
            },
            api,
            extraOptions,
          );

          if (refreshResult.data) {
            const resp = refreshResult.data as {
              success: boolean;
              data: {
                accessToken: string;
                expiresIn: number;
                sessionLocked?: boolean;
                user?: {
                  id: string; email: string; companyId: string;
                  roles: string[]; permissions: string[];
                  mustChangePassword: boolean;
                };
              };
            };

            if (resp.success && resp.data.accessToken) {
              // Store new token + user
              api.dispatch(setCredentials({
                user: resp.data.user ? {
                  id: resp.data.user.id,
                  email: resp.data.user.email,
                  companyId: resp.data.user.companyId,
                  roles: resp.data.user.roles,
                  permissions: resp.data.user.permissions,
                  mustChangePassword: resp.data.user.mustChangePassword,
                } : (api.getState() as RootState).auth.user!,
                accessToken: resp.data.accessToken,
                expiresIn: resp.data.expiresIn,
                ...(resp.data.sessionLocked ? { sessionLocked: true } : {}),
              }));
              return true;
            }
          }
          // Refresh failed — clear auth (surface IP block toast if blocked)
          const refreshBlockedMsg = extractIpBlockedMessage(refreshResult.error);
          if (refreshBlockedMsg) {
            handleIpBlockedLogout(api.dispatch, refreshBlockedMsg);
          } else {
            api.dispatch(clearAuth());
          }
          return false;
        } catch {
          api.dispatch(clearAuth());
          return false;
        } finally {
          isRefreshing = false;
          refreshPromise = null;
        }
      })();
    }

    const refreshed = await refreshPromise;
    if (refreshed) {
      // If refresh reported that this session is screen-locked, hold retry until unlocked
      if (!isLockExempt && (api.getState() as RootState).auth.sessionLocked) {
        await waitForSessionUnlock();
        if (!(api.getState() as RootState).auth.accessToken) {
          return { error: SESSION_ENDED_ERROR };
        }
      }
      // Retry original request with new token
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }

  return result;
};

/**
 * Returns a `baseQueryWithReauth` wrapper scoped to a sub-path under `/api/v1`
 * (e.g. `/bi`, `/condo`, `/mall`), inheriting automatic 401 refresh, session lock
 * hold/resume (423), and IP block handling (403).
 */
export function createScopedBaseQueryWithReauth(
  pathPrefix: string,
): BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> {
  const cleanPrefix = pathPrefix.replace(/\/+$/, '');
  return (args, api, extraOptions) => {
    if (typeof args === 'string') {
      const suffix = args.startsWith('/') ? args : `/${args}`;
      return baseQueryWithReauth(`${cleanPrefix}${suffix}`, api, extraOptions);
    }
    const suffix = args.url.startsWith('/') ? args.url : `/${args.url}`;
    return baseQueryWithReauth({ ...args, url: `${cleanPrefix}${suffix}` }, api, extraOptions);
  };
}
