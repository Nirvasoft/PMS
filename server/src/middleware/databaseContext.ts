import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { runWithDatabase } from '../common/database';
import {
  isMultiDbEnabled,
  hasOrgDatabase,
  resolveOrgIdByDomain,
  getDefaultOrgId,
} from '../common/tenantConfig';
import { AppError } from '../common/errors';

function decodeOrgIdFromJwt(token?: string | null): string | null {
  if (!token) return null;
  try {
    const decoded = jwt.decode(token) as { orgId?: unknown } | null;
    if (decoded && typeof decoded.orgId === 'string' && hasOrgDatabase(decoded.orgId)) {
      return decoded.orgId;
    }
  } catch {
    // Ignore malformed tokens — authMiddleware will reject them cleanly
  }
  return null;
}

function extractExplicitDomain(req: Request): string | null {
  const headerDomain = typeof req.headers['x-pms-domain'] === 'string'
    ? req.headers['x-pms-domain'].trim()
    : '';
  if (headerDomain) return headerDomain;

  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body === 'object') {
    if (typeof body.domain === 'string' && body.domain.trim()) return body.domain.trim();
    if (typeof body.companyCode === 'string' && body.companyCode.trim()) return body.companyCode.trim();
  }

  const query = req.query as Record<string, unknown> | undefined;
  if (query && typeof query === 'object') {
    if (typeof query.domain === 'string' && query.domain.trim()) return query.domain.trim();
    if (typeof query.code === 'string' && query.code.trim()) return query.code.trim();
  }

  return null;
}

/**
 * Multi-Database Routing Middleware (V6ERP-style domain -> orgId -> database).
 *
 * Must run BEFORE `authMiddleware` so every database query (including IP policy
 * checks, login, refresh, MFA verify, and module services) transparently routes
 * to the correct org's PostgreSQL database via AsyncLocalStorage.
 *
 * When `databases.json` is not configured, this middleware is a zero-overhead pass-through.
 */
export function databaseContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isMultiDbEnabled()) {
    next();
    return;
  }

  let orgId: string | null = null;

  // 1. Authenticated Bearer JWT carries the orgId bound at login
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    if (!token.startsWith('pms_sk_')) {
      orgId = decodeOrgIdFromJwt(token);
    }
  }

  // 2. MFA verification step carries orgId inside the short-lived mfaToken
  if (!orgId && req.path === '/api/v1/auth/mfa/verify') {
    const mfaToken = typeof (req.body as Record<string, unknown>)?.mfaToken === 'string'
      ? ((req.body as Record<string, unknown>).mfaToken as string)
      : null;
    orgId = decodeOrgIdFromJwt(mfaToken);
  }

  // 3. Explicit domain / companyCode (login, validate, SSO, public routes, API keys)
  const explicitDomain = extractExplicitDomain(req);
  if (!orgId && explicitDomain) {
    orgId = resolveOrgIdByDomain(explicitDomain);

    // Prevent leaking into a default DB when an unknown domain is explicitly supplied on login/validate
    if (!orgId) {
      if (req.method === 'POST' && req.path === '/api/v1/auth/login') {
        next(AppError.invalidCredentials());
        return;
      }
      if (req.method === 'GET' && req.path === '/api/v1/auth/company/validate') {
        res.json({ success: true, data: null });
        return;
      }
    }
  }

  // 4. Refresh cookie companion (`pmsOrgId`) so token refresh works after full browser reload
  if (!orgId) {
    const cookieOrgId = typeof req.cookies?.pmsOrgId === 'string' ? req.cookies.pmsOrgId.trim() : '';
    if (cookieOrgId && hasOrgDatabase(cookieOrgId)) {
      orgId = cookieOrgId;
    }
  }

  // 5. Fallback to defaultOrgId (if configured or single DB in databases.json)
  if (!orgId) {
    orgId = getDefaultOrgId();
  }

  req.dbOrgId = orgId ?? undefined;
  runWithDatabase(orgId, () => next());
}
