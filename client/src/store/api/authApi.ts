import { createApi } from '@reduxjs/toolkit/query/react';
import { setCredentials, setMfaPending, clearAuth } from '../slices/authSlice';
import { baseQueryWithReauth } from './baseQuery';
import { getDeviceFingerprint, getDeviceName } from '../../utils/deviceFingerprint';

interface LoginRequest {
  companyCode: string;
  email: string;
  password: string;
  rememberMe?: boolean;
  deviceFingerprint?: string;
  deviceName?: string;
  automationSignals?: string[];
}

interface LoginSuccessData {
  accessToken: string;
  expiresIn: number;
  tokenType: string;
  sessionLocked?: boolean;
  user: {
    id: string;
    email: string;
    companyId: string;
    companyCode: string;
    companyName: string;
    roles: string[];
    permissions: string[];
    mustChangePassword: boolean;
  };
}

interface MfaChallengeData {
  mfaRequired: true;
  mfaToken: string;
  mfaTokenExpiresIn: number;
}

interface MfaVerifyRequest {
  mfaToken: string;
  code: string;
  deviceFingerprint?: string;
  deviceName?: string;
  automationSignals?: string[];
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

// SSO Config types
export interface SsoConfigSummary {
  id: string;
  name: string;
  provider: string;
  protocol: string;
  isEnabled: boolean;
  isDefault: boolean;
  domainRestriction: string | null;
  autoProvision: boolean;
  scopes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SsoConfigDetail extends SsoConfigSummary {
  clientId: string | null;
  clientSecret: string | null;
  issuerUrl: string | null;
  authorizationUrl: string | null;
  tokenUrl: string | null;
  userInfoUrl: string | null;
  defaultRoleId: string | null;
  attributeMapping: Record<string, string>;
}

export interface PasswordPolicyRequirements {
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

export interface SecurityAlertPrefs {
  newDeviceLogin: { inApp: boolean; email: boolean };
  loginFailed: { inApp: boolean; email: boolean };
  accountLockout: { inApp: boolean; email: boolean };
  passwordChanged: { inApp: boolean; email: boolean };
  ipBlocked: { inApp: boolean; email: boolean };
}

export interface LockedAccountItem {
  id: string;
  targetType?: 'user' | 'device';
  email: string;
  fullName: string;
  deviceId?: string | null;
  deviceName?: string | null;
  deviceType?: string | null;
  os?: string | null;
  browser?: string | null;
  lastIp?: string | null;
  isManualLock?: boolean;
  failedAttempts: number;
  lockedAt: string | null;
  lockedReason: string;
  autoUnlockAt: string | null;
  isExpired: boolean;
}

export interface LockableUserItem {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
}

export interface MfaUserItem {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  mfaEnabled: boolean;
  mfaBackupCodesCount: number;
  lastLoginAt: string | null;
  isLocked: boolean;
}

export const authApi = createApi({
  reducerPath: 'authApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Devices', 'AuditLogs', 'IpPolicies', 'PasswordPolicy', 'Me', 'SsoConfigs', 'SecurityAlerts', 'LockedAccounts', 'MfaUsers'],
  endpoints: (builder) => ({
    login: builder.mutation<ApiResponse<LoginSuccessData | MfaChallengeData>, LoginRequest>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body, timeout: 20000 }),
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          if ('mfaRequired' in data.data && data.data.mfaRequired) {
            dispatch(setMfaPending({ mfaToken: (data.data as MfaChallengeData).mfaToken }));
          } else {
            const d = data.data as LoginSuccessData;
            dispatch(setCredentials({ user: d.user, accessToken: d.accessToken, expiresIn: d.expiresIn }));
          }
        } catch { /* handled by component */ }
      },
    }),

    verifyMfa: builder.mutation<ApiResponse<LoginSuccessData>, MfaVerifyRequest>({
      query: (body) => ({ url: '/auth/mfa/verify', method: 'POST', body }),
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          const d = data.data;
          dispatch(setCredentials({ user: d.user, accessToken: d.accessToken, expiresIn: d.expiresIn }));
        } catch { /* handled by component */ }
      },
    }),

    logout: builder.mutation<void, { allDevices?: boolean }>({
      query: (body) => ({ url: '/auth/logout', method: 'POST', body }),
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
        } catch { /* still clear */ }
        dispatch(clearAuth());
        dispatch(authApi.util.resetApiState());
      },
    }),

    refreshTokens: builder.mutation<ApiResponse<LoginSuccessData>, void>({
      query: () => ({
        url: '/auth/refresh',
        method: 'POST',
        body: {
          deviceFingerprint: getDeviceFingerprint(),
          deviceName: getDeviceName(),
        },
      }),
    }),

    getMe: builder.query<ApiResponse<Record<string, unknown>>, void>({
      query: () => '/auth/me',
      providesTags: ['Me'],
    }),

    // Idle session screen lock
    getSessionStatus: builder.query<
      ApiResponse<{
        locked: boolean;
        email: string;
        firstName?: string | null;
        lastName?: string | null;
        fullName: string;
        companyCode: string | null;
        companyName: string | null;
        sessionTimeoutMins: number;
      }>,
      void
    >({
      query: () => '/auth/session/status',
    }),

    lockSession: builder.mutation<ApiResponse<{ locked: boolean }>, void>({
      query: () => ({ url: '/auth/session/lock', method: 'POST' }),
    }),

    unlockSession: builder.mutation<ApiResponse<{ locked: boolean }>, { password: string }>({
      query: (body) => ({ url: '/auth/session/unlock', method: 'POST', body }),
    }),

    changePassword: builder.mutation<ApiResponse<null>, { currentPassword: string; newPassword: string; confirmPassword: string }>({
      query: (body) => ({ url: '/auth/password/change', method: 'POST', body }),
    }),

    requestPasswordReset: builder.mutation<ApiResponse<{ message: string }>, { email: string }>({
      query: (body) => ({ url: '/auth/password/reset-request', method: 'POST', body }),
    }),

    getResetPasswordPolicy: builder.query<
      ApiResponse<{
        valid: boolean;
        requirements: {
          minLength: number;
          requireUppercase: boolean;
          requireLowercase: boolean;
          requireNumber: boolean;
          requireSpecial: boolean;
          historyCount: number;
        } | null;
      }>,
      string
    >({
      query: (token) => ({ url: '/auth/password/reset-policy', params: { token } }),
    }),

    resetPassword: builder.mutation<ApiResponse<null>, { token: string; newPassword: string; confirmPassword: string }>({
      query: (body) => ({ url: '/auth/password/reset', method: 'POST', body }),
    }),

    // MFA
    setupMfa: builder.mutation<ApiResponse<{ secret: string; qrCodeDataUrl: string; backupCodes: string[] }>, void>({
      query: () => ({ url: '/auth/mfa/setup', method: 'POST' }),
    }),

    enableMfa: builder.mutation<ApiResponse<{ mfaEnabled: boolean }>, { secret: string; code: string; backupCodes: string[] }>({
      query: (body) => ({ url: '/auth/mfa/enable', method: 'POST', body }),
      invalidatesTags: ['Me'],
    }),

    disableMfa: builder.mutation<ApiResponse<{ mfaEnabled: boolean }>, { code: string }>({
      query: (body) => ({ url: '/auth/mfa/disable', method: 'POST', body }),
      invalidatesTags: ['Me'],
    }),

    regenerateMfaBackupCodes: builder.mutation<ApiResponse<{ backupCodes: string[]; remainingCount: number }>, { code: string }>({
      query: (body) => ({ url: '/auth/mfa/backup-codes/regenerate', method: 'POST', body }),
      invalidatesTags: ['Me'],
    }),

    getMfaUsers: builder.query<
      { success: boolean; data: MfaUserItem[]; meta: { total: number; enabled: number; disabled: number } },
      void
    >({
      query: () => '/auth/mfa/users',
      providesTags: ['MfaUsers'],
    }),

    resetUserMfa: builder.mutation<ApiResponse<{ id: string; mfaEnabled: boolean }>, string>({
      query: (id) => ({ url: `/auth/mfa/users/${id}/reset`, method: 'POST' }),
      invalidatesTags: ['MfaUsers', 'Me', 'AuditLogs'],
    }),

    // Devices
    getDevices: builder.query<ApiResponse<Array<Record<string, unknown>>>, { scope?: 'all' | 'mine' } | void>({
      query: (arg) => ({
        url: '/auth/devices',
        params: arg?.scope ? { scope: arg.scope } : undefined,
        headers: { 'X-Device-Fingerprint': getDeviceFingerprint() },
      }),
      providesTags: ['Devices'],
    }),

    renameDevice: builder.mutation<ApiResponse<Record<string, unknown>>, { deviceId: string; deviceName: string }>({
      query: ({ deviceId, deviceName }) => ({
        url: `/auth/devices/${deviceId}`,
        method: 'PATCH',
        body: { deviceName },
      }),
      invalidatesTags: ['Devices'],
    }),

    revokeDevice: builder.mutation<void, string>({
      query: (id) => ({ url: `/auth/devices/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Devices'],
    }),

    revokeOtherDevices: builder.mutation<ApiResponse<{ revokedCount: number }>, void>({
      query: () => ({
        url: '/auth/devices/others',
        method: 'DELETE',
        headers: { 'X-Device-Fingerprint': getDeviceFingerprint() },
      }),
      invalidatesTags: ['Devices'],
    }),

    // Audit logs
    getAuditLogs: builder.query<{ success: boolean; data: Array<Record<string, unknown>>; meta: Record<string, number> }, Record<string, string>>({
      query: (params) => ({ url: '/auth/audit-logs', params }),
      providesTags: ['AuditLogs'],
    }),

    // User Activity Trace Map (Super Admin)
    getActivityTraceSessions: builder.query<{
      success: boolean;
      data: Array<{
        sessionKey: string;
        sessionId: string | null;
        userId: string;
        user: { id: string; email: string; fullName: string };
        deviceId: string | null;
        deviceName: string;
        ipAddress: string | null;
        eventCount: number;
        startedAt: string;
        lastActivityAt: string;
        lastLabel: string;
        modules: string[];
        automationSuspected?: boolean;
        automationSignals?: string[];
        isCurrentDevice?: boolean;
        counts: { auth: number; page_view: number; search: number; click: number; api: number };
      }>;
    }, { days?: number; from?: string; to?: string; userId?: string; search?: string; eventType?: string; limit?: number } | void>({
      query: (params) => ({ url: '/auth/activity-trace/sessions', params: params || {} }),
      providesTags: ['AuditLogs'],
    }),

    getActivityTraceTimeline: builder.query<{
      success: boolean;
      data: Array<{
        id: string;
        userId: string;
        sessionId: string | null;
        deviceId: string | null;
        deviceName: string | null;
        ipAddress: string | null;
        eventType: string;
        module: string | null;
        path: string | null;
        label: string;
        detail: Record<string, unknown> | null;
        status: string;
        createdAt: string;
      }>;
    }, { sessionId?: string; userId?: string; days?: number; from?: string; to?: string; eventType?: string; search?: string; limit?: number }>({
      query: (params) => ({ url: '/auth/activity-trace/timeline', params }),
      providesTags: ['AuditLogs'],
    }),

    // IP Policies
    getIpPolicies: builder.query<{
      success: boolean;
      data: Array<Record<string, unknown>>;
      meta?: { currentIp?: string; currentIpAllowed?: boolean };
    }, void>({
      query: () => '/auth/ip-policies',
      providesTags: ['IpPolicies'],
    }),

    createIpPolicy: builder.mutation<
      { success: boolean; data: Record<string, unknown>; meta?: { revokedSessions?: number; kickedSockets?: number } },
      Record<string, unknown>
    >({
      query: (body) => ({ url: '/auth/ip-policies', method: 'POST', body }),
      invalidatesTags: ['IpPolicies'],
    }),

    toggleIpPolicy: builder.mutation<
      { success: boolean; data: Record<string, unknown>; meta?: { revokedSessions?: number; kickedSockets?: number } },
      { id: string; isActive: boolean }
    >({
      query: ({ id, isActive }) => ({ url: `/auth/ip-policies/${id}/toggle`, method: 'PATCH', body: { isActive } }),
      invalidatesTags: ['IpPolicies'],
    }),

    deleteIpPolicy: builder.mutation<void, string>({
      query: (id) => ({ url: `/auth/ip-policies/${id}`, method: 'DELETE' }),
      invalidatesTags: ['IpPolicies'],
    }),

    // Locked Accounts (Admin)
    getLockedAccounts: builder.query<ApiResponse<LockedAccountItem[]>, void>({
      query: () => '/auth/locked-accounts',
      providesTags: ['LockedAccounts'],
    }),

    getLockableUsers: builder.query<ApiResponse<LockableUserItem[]>, void>({
      query: () => '/auth/lockable-users',
      providesTags: ['LockedAccounts'],
    }),

    lockAccount: builder.mutation<
      ApiResponse<{ id: string; isLocked: boolean; isManualLock: boolean; autoUnlockAt?: string | null }>,
      { userId: string; reason?: string; durationMinutes?: number | null }
    >({
      query: (body) => ({ url: '/auth/locked-accounts/lock', method: 'POST', body }),
      invalidatesTags: ['LockedAccounts', 'Devices', 'AuditLogs', 'MfaUsers'],
    }),

    unlockAccount: builder.mutation<ApiResponse<{ id: string; unlocked: boolean }>, string>({
      query: (id) => ({ url: `/auth/locked-accounts/${id}/unlock`, method: 'POST' }),
      invalidatesTags: ['LockedAccounts', 'AuditLogs', 'MfaUsers'],
    }),

    lockDevice: builder.mutation<
      ApiResponse<{ id: string; targetType: 'device'; isLocked: boolean; autoUnlockAt?: string | null }>,
      { deviceId: string; reason?: string; durationMinutes?: number | null }
    >({
      query: ({ deviceId, ...body }) => ({ url: `/auth/devices/${deviceId}/lock`, method: 'POST', body }),
      invalidatesTags: ['LockedAccounts', 'Devices', 'AuditLogs'],
    }),

    unlockDevice: builder.mutation<ApiResponse<{ id: string; unlocked: boolean }>, string>({
      query: (deviceId) => ({ url: `/auth/devices/${deviceId}/unlock`, method: 'POST' }),
      invalidatesTags: ['LockedAccounts', 'Devices', 'AuditLogs'],
    }),

    unlockAllAccounts: builder.mutation<ApiResponse<{ unlockedCount: number }>, void>({
      query: () => ({ url: '/auth/locked-accounts/unlock-all', method: 'POST' }),
      invalidatesTags: ['LockedAccounts', 'Devices', 'AuditLogs', 'MfaUsers'],
    }),

    // Password Policy
    getPasswordRequirements: builder.query<ApiResponse<PasswordPolicyRequirements>, void>({
      query: () => '/auth/password-policy/requirements',
      providesTags: ['PasswordPolicy'],
    }),

    getPasswordPolicy: builder.query<ApiResponse<Record<string, unknown> | null>, void>({
      query: () => '/auth/password-policy',
      providesTags: ['PasswordPolicy'],
    }),

    updatePasswordPolicy: builder.mutation<void, Record<string, unknown>>({
      query: (body) => ({ url: '/auth/password-policy', method: 'PUT', body }),
      invalidatesTags: ['PasswordPolicy', 'Me'],
    }),

    // Security Alert Preferences
    getSecurityAlerts: builder.query<ApiResponse<SecurityAlertPrefs>, void>({
      query: () => '/auth/security-alerts',
      providesTags: ['SecurityAlerts'],
    }),

    updateSecurityAlerts: builder.mutation<ApiResponse<SecurityAlertPrefs>, SecurityAlertPrefs>({
      query: (body) => ({ url: '/auth/security-alerts', method: 'PUT', body }),
      invalidatesTags: ['SecurityAlerts'],
    }),

    // Company info (public, pre-login) — count + single company auto-fill
    getCompanyInfo: builder.query<ApiResponse<{ count: number; singleCompany: { code: string; name: string; logoUrl: string | null } | null }>, void>({
      query: () => '/auth/company/info',
    }),

    // SSO public — returns enabled providers for a company code (for login page buttons)
    getSsoProviders: builder.query<ApiResponse<{ id: string; name: string; provider: string; protocol: string; companyId: string }[]>, string>({
      query: (companyCode) => `/auth/sso/providers?companyCode=${encodeURIComponent(companyCode)}`,
    }),

    // ─── SSO Config Admin ────────────────────────

    getSsoConfigs: builder.query<ApiResponse<SsoConfigSummary[]>, void>({
      query: () => '/auth/sso/configs',
      providesTags: ['SsoConfigs'],
    }),

    getSsoConfig: builder.query<ApiResponse<SsoConfigDetail>, string>({
      query: (id) => `/auth/sso/configs/${id}`,
      providesTags: ['SsoConfigs'],
    }),

    createSsoConfig: builder.mutation<ApiResponse<SsoConfigDetail>, Record<string, unknown>>({
      query: (body) => ({ url: '/auth/sso/configs', method: 'POST', body }),
      invalidatesTags: ['SsoConfigs'],
    }),

    updateSsoConfig: builder.mutation<ApiResponse<SsoConfigDetail>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/auth/sso/configs/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['SsoConfigs'],
    }),

    deleteSsoConfig: builder.mutation<void, string>({
      query: (id) => ({ url: `/auth/sso/configs/${id}`, method: 'DELETE' }),
      invalidatesTags: ['SsoConfigs'],
    }),

    toggleSsoConfig: builder.mutation<ApiResponse<SsoConfigDetail>, { id: string; enabled: boolean }>({
      query: ({ id, enabled }) => ({ url: `/auth/sso/configs/${id}/toggle`, method: 'PATCH', body: { enabled } }),
      invalidatesTags: ['SsoConfigs'],
    }),

    sendVerificationEmail: builder.mutation<ApiResponse<{ message?: string }>, void>({
      query: () => ({ url: '/auth/send-verification', method: 'POST' }),
    }),

    sendActivityTraceBatch: builder.mutation<void, { deviceFingerprint: string; events: unknown[] }>({
      query: (body) => ({
        url: '/auth/activity-trace/batch',
        method: 'POST',
        body,
      }),
    }),
  }),
});

export const {
  useLoginMutation,
  useVerifyMfaMutation,
  useLogoutMutation,
  useRefreshTokensMutation,
  useGetMeQuery,
  useGetSessionStatusQuery,
  useLockSessionMutation,
  useUnlockSessionMutation,
  useChangePasswordMutation,
  useRequestPasswordResetMutation,
  useGetResetPasswordPolicyQuery,
  useResetPasswordMutation,
  useSetupMfaMutation,
  useEnableMfaMutation,
  useDisableMfaMutation,
  useRegenerateMfaBackupCodesMutation,
  useGetMfaUsersQuery,
  useResetUserMfaMutation,
  useGetDevicesQuery,
  useRenameDeviceMutation,
  useRevokeDeviceMutation,
  useRevokeOtherDevicesMutation,
  useGetAuditLogsQuery,
  useLazyGetAuditLogsQuery,
  useGetActivityTraceSessionsQuery,
  useGetActivityTraceTimelineQuery,
  useGetIpPoliciesQuery,
  useCreateIpPolicyMutation,
  useToggleIpPolicyMutation,
  useDeleteIpPolicyMutation,
  useGetLockedAccountsQuery,
  useGetLockableUsersQuery,
  useLockAccountMutation,
  useUnlockAccountMutation,
  useLockDeviceMutation,
  useUnlockDeviceMutation,
  useUnlockAllAccountsMutation,
  useGetPasswordRequirementsQuery,
  useGetPasswordPolicyQuery,
  useUpdatePasswordPolicyMutation,
  useGetSecurityAlertsQuery,
  useUpdateSecurityAlertsMutation,
  useGetCompanyInfoQuery,
  // SSO
  useLazyGetSsoProvidersQuery,
  useGetSsoConfigsQuery,
  useGetSsoConfigQuery,
  useCreateSsoConfigMutation,
  useUpdateSsoConfigMutation,
  useDeleteSsoConfigMutation,
  useToggleSsoConfigMutation,
  useSendVerificationEmailMutation,
  useSendActivityTraceBatchMutation,
} = authApi;
