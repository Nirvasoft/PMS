import { Request, Response, NextFunction } from 'express';
import { AppError } from '../../../common/errors';

/**
 * Returns true if the request was authenticated via a `pms_sk_*` API key
 * rather than an interactive user JWT session.
 */
export function isApiKeyRequest(req: Request): boolean {
  const user = req.user;
  if (!user) return false;
  if (String(user.email || '').startsWith('apikey:')) return true;
  const roles = (user.roles || []).map((r) => String(r).trim().toLowerCase());
  return roles.includes('api_key');
}

/**
 * Returns true ONLY for interactive (non-API-key) users holding the Super Admin role.
 */
export function isSuperAdminRequest(req: Request): boolean {
  if (!req.user || isApiKeyRequest(req)) return false;
  const roles = req.user.roles || [];
  return roles.some(
    (r) => String(r).trim().toLowerCase().replace(/\s+/g, '_') === 'super_admin',
  );
}

/**
 * Middleware: requires an interactive Super Admin session (blocks regular admins, staff, tenants, and API keys).
 */
export function requireSuperAdmin() {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }
    if (!isSuperAdminRequest(req)) {
      throw AppError.forbidden('This action is restricted to Super Admin accounts only.');
    }
    next();
  };
}

/**
 * Middleware: requires an interactive user session (rejects API keys).
 */
export function requireInteractiveUser() {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }
    if (isApiKeyRequest(req)) {
      throw AppError.forbidden('API keys are not permitted to access this endpoint.');
    }
    next();
  };
}

/**
 * Middleware: rejects Tenant/Resident portal-only accounts and API keys from staff endpoints.
 */
export function requireStaffSession() {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }
    if (isApiKeyRequest(req)) {
      throw AppError.forbidden('API keys are not permitted to access this endpoint.');
    }
    const roles = (req.user.roles || []).map((r) => String(r).trim().toLowerCase().replace(/\s+/g, '_'));
    const portalOnlyRoles = new Set(['tenant', 'resident', 'portal_user', 'portal_tenant', 'portal_resident']);
    if (roles.length === 0 || roles.every((r) => portalOnlyRoles.has(r))) {
      throw AppError.forbidden('Staff access is required for this endpoint.');
    }
    next();
  };
}

/**
 * Middleware factory: requires the authenticated user to have at least one of the specified roles.
 *
 * Usage:
 *   router.get('/admin-only', requireRole('Super Admin', 'Admin'), handler);
 */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }
    if (isApiKeyRequest(req)) {
      throw AppError.forbidden('API keys cannot satisfy role-restricted endpoints.');
    }

    const userRoles: string[] = req.user.roles || [];
    const hasRole = roles.some((role) => userRoles.includes(role));

    if (!hasRole) {
      throw AppError.forbidden(
        `This action requires one of these roles: ${roles.join(', ')}`,
      );
    }

    next();
  };
}

/**
 * Middleware factory: requires the authenticated user to have at least one of the specified permissions.
 *
 * Usage:
 *   router.post('/provision', requirePermission('companies.provision'), handler);
 */
export function requirePermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }

    const isSuperAdmin = isSuperAdminRequest(req);
    const isApiKey = isApiKeyRequest(req);

    // API keys may ONLY match colon-scoped external scopes (e.g. `leases:read`),
    // never internal dot-notation user RBAC permissions (e.g. `companies.provision`, `users.manage-roles`).
    const userPerms: string[] = (req.user.permissions || []).filter((p) =>
      isApiKey ? p.includes(':') : true,
    );
    const hasPermission = isSuperAdmin || permissions.some((perm) => userPerms.includes(perm));

    if (!hasPermission) {
      throw AppError.forbidden(
        `This action requires one of these permissions: ${permissions.join(', ')}`,
      );
    }

    next();
  };
}

export interface ModuleAccessOptions {
  /** Permissions allowing safe read requests (GET/HEAD/OPTIONS). Write permissions also grant read. */
  read: string[];
  /** Permissions allowing mutating requests (POST/PUT/PATCH/DELETE). Defaults to `read` if omitted. */
  write?: string[];
  /** Optional external API key colon-scopes allowed for read requests (e.g. ['leases:read']). */
  apiReadScopes?: string[];
  /** Optional external API key colon-scopes allowed for write requests (e.g. ['leases:write']). */
  apiWriteScopes?: string[];
  /** Block Tenant/Resident portal-only accounts (default: true). */
  staffOnly?: boolean;
}

const SAFE_READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PORTAL_ONLY_ROLES = new Set([
  'tenant',
  'resident',
  'portal_user',
  'portal_tenant',
  'portal_resident',
]);

/**
 * Unified RBAC middleware for route modules:
 *  - Super Admin (interactive) always passes.
 *  - API keys pass ONLY if they hold an explicit matching colon-scope in `apiReadScopes`/`apiWriteScopes`.
 *  - Portal-only accounts (Tenant/Resident) are denied by default (`staffOnly: true`).
 *  - Interactive staff must hold at least one matching read (or write) permission on safe methods,
 *    and at least one matching write permission on mutating methods.
 */
export function requireModuleAccess(options: ModuleAccessOptions) {
  const writePerms = options.write ?? options.read;
  const readPerms = Array.from(new Set([...options.read, ...writePerms]));
  const apiReadScopes = options.apiReadScopes ?? [];
  const apiWriteScopes = options.apiWriteScopes ?? [];
  const staffOnly = options.staffOnly !== false;

  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.tokenInvalid();
    }

    if (isSuperAdminRequest(req)) {
      next();
      return;
    }

    const isRead = SAFE_READ_METHODS.has(req.method.toUpperCase());

    if (isApiKeyRequest(req)) {
      const allowedScopes = isRead
        ? Array.from(new Set([...apiReadScopes, ...apiWriteScopes]))
        : apiWriteScopes;
      const keyScopes = (req.user.permissions || []).filter((p) => p.includes(':'));
      if (allowedScopes.length > 0 && allowedScopes.some((s) => keyScopes.includes(s))) {
        next();
        return;
      }
      throw AppError.forbidden('API key does not have the required scope for this endpoint.');
    }

    if (staffOnly) {
      const roles = (req.user.roles || []).map((r) =>
        String(r).trim().toLowerCase().replace(/\s+/g, '_'),
      );
      if (roles.length === 0 || roles.every((r) => PORTAL_ONLY_ROLES.has(r))) {
        throw AppError.forbidden('Staff access is required for this endpoint.');
      }
    }

    const requiredPerms = isRead ? readPerms : writePerms;
    const userPerms = req.user.permissions || [];
    if (requiredPerms.some((perm) => userPerms.includes(perm))) {
      next();
      return;
    }

    throw AppError.forbidden(
      `This action requires one of these permissions: ${requiredPerms.join(', ')}`,
    );
  };
}
