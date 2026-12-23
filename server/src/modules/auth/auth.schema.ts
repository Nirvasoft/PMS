import net from 'net';
import { z } from 'zod';

// ── Login ─────────────────────────────────────

export const loginSchema = z.object({
  body: z.object({
    companyCode: z.string().max(20).default(''),
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
    rememberMe: z.boolean().optional(),
    deviceFingerprint: z.string().max(255).optional(),
    deviceName: z.string().max(255).optional(),
    automationSignals: z.array(z.string().max(40)).max(10).optional(),
  }),
});

// ── MFA ───────────────────────────────────────

export const mfaVerifySchema = z.object({
  body: z.object({
    mfaToken: z.string().min(1, 'MFA token is required'),
    code: z.string().trim().min(6).max(12, 'Code must be 6-12 characters'),
    deviceFingerprint: z.string().max(255).optional(),
    deviceName: z.string().max(255).optional(),
    automationSignals: z.array(z.string().max(40)).max(10).optional(),
  }),
});

export const mfaEnableSchema = z.object({
  body: z.object({
    secret: z.string().min(1, 'Secret is required'),
    code: z.string().trim().min(6).max(8, 'Code must be 6-8 characters'),
    backupCodes: z.array(z.string()).optional(),
  }),
});

export const mfaDisableSchema = z.object({
  body: z.object({
    code: z.string().trim().min(6).max(8, 'Code must be 6-8 characters'),
  }),
});

export const mfaRegenerateBackupCodesSchema = z.object({
  body: z.object({
    code: z.string().regex(/^\d{6}$/, 'A 6-digit authenticator code is required'),
  }),
});

// ── Password ──────────────────────────────────

export const passwordResetRequestSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
  }),
});

export const passwordResetSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'Token is required'),
    newPassword: z.string().min(1, 'New password is required'),
    confirmPassword: z.string().min(1, 'Confirm password is required'),
  }).refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  }),
});

export const passwordChangeSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(1, 'New password is required'),
    confirmPassword: z.string().min(1, 'Confirm password is required'),
  }).refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  }),
});

// ── Logout ────────────────────────────────────

export const logoutSchema = z.object({
  body: z.object({
    allDevices: z.boolean().optional(),
  }),
});

// ── Email Verification ────────────────────────

export const verifyEmailSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'Token is required'),
  }),
});

// ── IP Policy (Admin) ─────────────────────────

function isValidIpOrCidr(val: string): boolean {
  const parts = val.split('/');
  if (parts.length > 2) return false;
  const [ipPart, prefixPart] = parts;
  const ipVersion = net.isIP(ipPart);
  if (ipVersion === 0) return false;
  if (prefixPart === undefined) return true;
  if (!/^\d+$/.test(prefixPart)) return false;
  const bits = Number(prefixPart);
  return ipVersion === 4 ? bits >= 0 && bits <= 32 : bits >= 0 && bits <= 128;
}

export const createIpPolicySchema = z.object({
  body: z.object({
    cidr: z
      .string()
      .trim()
      .min(1, 'IP address or CIDR is required')
      .max(50, 'IP address or CIDR must be at most 50 characters')
      .refine(isValidIpOrCidr, 'Invalid IP address or CIDR (e.g. 192.168.1.10 or 192.168.1.0/24)'),
    policyType: z.preprocess(
      (v) => (v === 'block' || v === 'blacklist' ? 'deny' : v === 'whitelist' ? 'allow' : v),
      z.enum(['allow', 'deny']),
    ),
    description: z.string().trim().max(255).optional(),
    userId: z.string().uuid().optional(),
    isActive: z.boolean().optional(),
  }),
});

export const toggleIpPolicySchema = z.object({
  body: z.object({
    isActive: z.boolean({ required_error: 'isActive is required' }),
  }),
  params: z.object({
    id: z.string().uuid('Invalid policy ID'),
  }),
});

// ── Password Policy (Admin) ───────────────────

export const updatePasswordPolicySchema = z.object({
  body: z.object({
    minLength: z.number().int().min(6).max(128).optional(),
    requireUppercase: z.boolean().optional(),
    requireLowercase: z.boolean().optional(),
    requireNumber: z.boolean().optional(),
    requireNumbers: z.boolean().optional(),
    requireSpecial: z.boolean().optional(),
    requireSpecialChars: z.boolean().optional(),
    maxAgeDays: z.number().int().min(0).max(365).optional(),
    historyCount: z.number().int().min(0).max(24).optional(),
    preventReuse: z.number().int().min(0).max(24).optional(),
    maxFailedAttempts: z.number().int().min(1).max(20).optional(),
    maxLoginAttempts: z.number().int().min(1).max(20).optional(),
    lockoutThreshold: z.number().int().min(1).max(20).optional(),
    lockoutDurationMins: z.number().int().min(1).max(1440).optional(),
    lockoutDurationMinutes: z.number().int().min(1).max(1440).optional(),
    sessionTimeoutMins: z.number().int().min(1).max(1440).optional(),
    maxConcurrentDevices: z.number().int().min(0).max(20).optional(),
    mfaRequired: z.boolean().optional(),
  }),
});

// ── Security Alert Preferences ────────────────

export const updateSecurityAlertsSchema = z.object({
  body: z.object({
    newDeviceLogin: z.object({ inApp: z.boolean(), email: z.boolean() }).optional(),
    loginFailed: z.object({ inApp: z.boolean(), email: z.boolean() }).optional(),
    accountLockout: z.object({ inApp: z.boolean(), email: z.boolean() }).optional(),
    passwordChanged: z.object({ inApp: z.boolean(), email: z.boolean() }).optional(),
    ipBlocked: z.object({ inApp: z.boolean(), email: z.boolean() }).optional(),
  }),
});

// ── SSO Config (Admin) ────────────────────────

export const createSsoConfigSchema = z.object({
  body: z.object({
    name: z.string().min(1, 'Name is required').max(100),
    provider: z.string().min(1).max(50),
    protocol: z.enum(['oidc', 'saml']).default('oidc'),
    clientId: z.string().max(500).optional(),
    clientSecret: z.string().max(500).optional(),
    issuerUrl: z.string().url().optional().or(z.literal('')),
    authorizationUrl: z.string().url().optional().or(z.literal('')),
    tokenUrl: z.string().url().optional().or(z.literal('')),
    userInfoUrl: z.string().url().optional().or(z.literal('')),
    scopes: z.string().max(500).optional(),
    autoProvision: z.boolean().optional(),
    defaultRoleId: z.string().uuid().optional().or(z.literal('')),
    domainRestriction: z.string().max(255).optional(),
    attributeMapping: z.record(z.string()).optional(),
  }),
});

export const updateSsoConfigSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(100).optional(),
    provider: z.string().min(1).max(50).optional(),
    protocol: z.enum(['oidc', 'saml']).optional(),
    clientId: z.string().max(500).optional(),
    clientSecret: z.string().max(500).optional(),
    issuerUrl: z.string().url().optional().or(z.literal('')),
    authorizationUrl: z.string().url().optional().or(z.literal('')),
    tokenUrl: z.string().url().optional().or(z.literal('')),
    userInfoUrl: z.string().url().optional().or(z.literal('')),
    scopes: z.string().max(500).optional(),
    autoProvision: z.boolean().optional(),
    defaultRoleId: z.string().uuid().optional().or(z.literal('')),
    domainRestriction: z.string().max(255).optional(),
    attributeMapping: z.record(z.string()).optional(),
  }),
  params: z.object({
    id: z.string().uuid('Invalid config ID'),
  }),
});

export const toggleSsoConfigSchema = z.object({
  body: z.object({
    enabled: z.boolean({ required_error: 'enabled is required' }),
  }),
  params: z.object({
    id: z.string().uuid('Invalid config ID'),
  }),
});

// ── Params-only schemas ───────────────────────

export const uuidParamSchema = z.object({
  params: z.object({
    id: z.string().uuid('Invalid ID'),
  }),
});

export const deviceIdParamSchema = z.object({
  params: z.object({
    deviceId: z.string().uuid('Invalid device ID'),
  }),
});

export const renameDeviceSchema = z.object({
  params: z.object({
    deviceId: z.string().uuid('Invalid device ID'),
  }),
  body: z.object({
    deviceName: z.string().trim().min(1, 'Device label is required').max(100, 'Device label is too long'),
  }),
});

export const lockAccountSchema = z.object({
  body: z.object({
    userId: z.string().uuid('Valid user is required'),
    reason: z.string().trim().max(255, 'Reason is too long').optional(),
    durationMinutes: z.number().int().min(1, 'Duration must be at least 1 minute').max(43200, 'Maximum lock duration is 30 days (43,200 minutes)').nullable().optional(),
  }),
});

export const lockDeviceSchema = z.object({
  params: z.object({
    deviceId: z.string().uuid('Invalid device ID'),
  }),
  body: z.object({
    reason: z.string().trim().max(255, 'Reason is too long').optional(),
    durationMinutes: z.number().int().min(1, 'Duration must be at least 1 minute').max(43200, 'Maximum lock duration is 30 days (43,200 minutes)').nullable().optional(),
  }),
});
