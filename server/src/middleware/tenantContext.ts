import { Request, Response, NextFunction } from 'express';
import { AppError } from '../common/errors';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tenant Context Middleware
 *
 * Validates that authenticated requests carry a well-formed `req.user.companyId` UUID.
 * Tenant isolation is enforced explicitly via `companyId` predicates on queries (and
 * transactional `withTenantContext()` when needed) rather than session-level `SET` on
 * pooled connections, eliminating connection-pool tenant leakage and per-request DB overhead.
 */
export function tenantContextMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (req.user?.companyId && !UUID_RE.test(req.user.companyId)) {
    next(AppError.tokenInvalid());
    return;
  }
  next();
}
