import { Request, Response, NextFunction } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { tokenService } from '../modules/auth/services/token.service';
import { ipPolicyService } from '../modules/auth/services/ip-policy.service';
import { activityTraceService } from '../modules/auth/services/activity-trace.service';
import { AppError } from '../common/errors';
import { logger } from '../common/logger';
import type { JwtPayload } from '../modules/auth/interfaces/auth.interfaces';

// Extend Express Request
declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
      requestContext?: {
        ipAddress: string;
        userAgent: string;
      };
      /** Populated by TenantPortalGuard for /portal routes */
      portalContext?: {
        residentId: string | null;
        tenantId: string | null;
        propertyId: string | null;
        unitId: string | null;
        residentType: string | null;
        isAdmin: boolean;
      } | null;
    }
  }
}

/** Public routes that skip JWT auth */
const PUBLIC_ROUTES = [
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/mfa/verify',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/password/reset-request',
  'GET /api/v1/auth/password/reset-policy',
  'POST /api/v1/auth/password/reset',
  'GET /api/v1/health',
  'POST /api/v1/invitations/accept',
  'POST /api/v1/auth/verify-email',
  'GET /api/v1/auth/company/validate',
  'GET /api/v1/auth/company/info',
  'GET /api/v1/auth/sso/initiate',
  'GET /api/v1/auth/sso/callback',
  'GET /api/v1/auth/sso/providers',
];

/** Authenticated routes still reachable while the session is screen-locked */
const SESSION_LOCK_EXEMPT_ROUTES = [
  'GET /api/v1/auth/session/status',
  'POST /api/v1/auth/session/lock',
  'POST /api/v1/auth/session/unlock',
  'POST /api/v1/auth/logout',
];

/**
 * JWT Authentication middleware.
 * Skips public routes, validates access tokens, checks blacklist.
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const routeKey = `${req.method} ${req.path}`;
  if (PUBLIC_ROUTES.includes(routeKey)) {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw AppError.tokenInvalid();
  }

  const token = authHeader.slice(7);

  // API key requests are handled by apiKeyAuth middleware, skip JWT here
  if (token.startsWith('pms_sk_')) {
    return next();
  }

  const payload = tokenService.verifyAccessToken(token);
  const clientIp = req.requestContext?.ipAddress || '0.0.0.0';

  // Check access token blacklist, revoked device sessions, and active IP access policy (async)
  Promise.all([
    tokenService.isAccessTokenBlacklisted(payload.jti),
    tokenService.isSessionRevoked(payload.sessionId),
    ipPolicyService.checkIp(payload.companyId, payload.sub, clientIp),
    tokenService.isSessionLocked(payload.sessionId),
  ]).then(([blacklisted, sessionRevoked, ipAllowed, sessionLocked]) => {
    if (blacklisted || sessionRevoked) {
      return next(AppError.tokenInvalid());
    }
    if (!ipAllowed) {
      res.clearCookie('refreshToken', { path: '/api/v1/auth' });
      void tokenService.revokeSessionByFamily(payload.sub, payload.sessionId, 'ip_blocked').catch(() => {});
      return next(AppError.ipBlocked());
    }
    if (sessionLocked && !SESSION_LOCK_EXEMPT_ROUTES.includes(routeKey)) {
      return next(new AppError(423, 'SESSION_LOCKED', 'Your session is locked. Enter your password to continue.'));
    }
    req.user = payload;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      res.on('finish', () => {
        const fp =
          (typeof req.headers['x-device-fingerprint'] === 'string' && req.headers['x-device-fingerprint']) ||
          null;
        activityTraceService.recordApiRequest({
          companyId: payload.companyId,
          userId: payload.sub,
          sessionId: payload.sessionId,
          fingerprint: fp,
          userAgent: req.requestContext?.userAgent || req.headers['user-agent'] || null,
          ipAddress: clientIp,
          method: req.method,
          path: req.originalUrl || req.path,
          statusCode: res.statusCode,
        });
      });
    }
    next();
  }).catch(next);
}

/**
 * Normalize raw socket / proxy IP addresses:
 * - "::1" / "0:0:0:0:0:0:0:1" -> "127.0.0.1"
 * - "::ffff:192.168.1.5" -> "192.168.1.5"
 */
function normalizeIpAddress(raw?: string | null): string {
  const ip = (raw || '').trim();
  if (!ip) return '0.0.0.0';
  if (ip === '::1' || ip === '0:0:0:0:0:0:0:1') return '127.0.0.1';
  if (/^::ffff:/i.test(ip)) return ip.slice(7);
  return ip;
}

/**
 * Extracts request context (IP, user agent) for audit logging
 */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  // Only trust proxy forwarding headers when Express `trust proxy` is enabled (production behind
  // a configured reverse proxy). In direct/local connections, use req.socket.remoteAddress so
  // clients cannot spoof CF-Connecting-IP / X-Forwarded-For to bypass IP allow/deny policies.
  const proxyTrusted = Boolean(req.app?.get?.('trust proxy'));
  let rawIp: string;
  if (proxyTrusted) {
    rawIp =
      (process.env.TRUST_CLOUDFLARE_HEADER === 'true'
        ? (req.headers['cf-connecting-ip'] as string)?.trim()
        : undefined)
      || req.ip
      || req.socket.remoteAddress
      || '0.0.0.0';
  } else {
    rawIp = req.socket.remoteAddress || '0.0.0.0';
  }

  req.requestContext = {
    ipAddress: normalizeIpAddress(rawIp),
    userAgent: req.headers['user-agent'] || 'unknown',
  };
  next();
}

/**
 * Global error handler — converts AppError to structured JSON response
 */
export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      errors: [{ code: err.code, message: err.message, ...(err.meta && { meta: err.meta }) }],
    });
    return;
  }

  // Zod validation errors — surface field-level messages as 422
  if (err instanceof ZodError) {
    const message = err.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
    res.status(422).json({
      success: false,
      errors: [{ code: 'VALIDATION_ERROR', message }],
    });
    return;
  }

  // Upload errors (multer) are the caller's fault, not ours — surface the
  // real reason as a 400 instead of burying it in a generic 500.
  if (err instanceof MulterError) {
    res.status(400).json({
      success: false,
      errors: [{ code: `UPLOAD_${err.code}`, message: err.message }],
    });
    return;
  }
  if (isFileFilterRejection(err)) {
    res.status(400).json({
      success: false,
      errors: [{ code: 'UPLOAD_REJECTED', message: err.message }],
    });
    return;
  }

  // Body-parser & Express HTTP client errors (e.g., malformed JSON 400, payload too large 413)
  const httpStatus = (err as any).statusCode ?? (err as any).status;
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
    const code = httpStatus === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST';
    res.status(httpStatus).json({
      success: false,
      errors: [{ code, message: err.message || 'Invalid request' }],
    });
    return;
  }

  // Prisma client validation errors (missing required field / bad type)
  if (err.name === 'PrismaClientValidationError') {
    logger.warn('Prisma validation error', { method: req.method, path: req.originalUrl, message: err.message });
    res.status(400).json({
      success: false,
      errors: [{ code: 'VALIDATION_ERROR', message: 'Invalid request parameters or payload' }],
    });
    return;
  }

  // Prisma known request errors
  if ((err as any).code?.startsWith('P')) {
    const prismaCode = (err as any).code as string;
    const meta = (err as any).meta as Record<string, unknown> | undefined;

    let statusCode = 400;
    let message = 'Database error';

    switch (prismaCode) {
      case 'P2002':
        message = `A record with this ${meta?.target ? (meta.target as string[]).join(', ') : 'value'} already exists`;
        statusCode = 409;
        break;
      case 'P2003':
        message = `Referenced record does not exist (foreign key constraint on ${meta?.field_name ?? 'unknown field'})`;
        statusCode = 400;
        break;
      case 'P2023':
        message = 'Invalid identifier format';
        statusCode = 400;
        break;
      case 'P2024':
        message = 'Database connection pool timed out; please retry';
        statusCode = 503;
        break;
      case 'P2025':
        message = (meta?.cause as string) ?? 'Record not found';
        statusCode = 404;
        break;
      case 'P2034':
        message = 'Transaction conflict; please retry';
        statusCode = 409;
        break;
      default:
        message = process.env.NODE_ENV === 'production'
          ? 'A database error occurred'
          : ((err as any).message ?? 'Database error');
        statusCode = 500;
    }

    logger.error(`Prisma error [${prismaCode}]`, {
      prismaCode,
      method: req.method,
      path: req.originalUrl,
      message: (err as Error).message,
    });
    res.status(statusCode).json({
      success: false,
      errors: [{ code: prismaCode, message }],
    });
    return;
  }

  // Unexpected errors
  logger.error('Unhandled API error', {
    method: req.method,
    path: req.originalUrl,
    message: err.message,
    stack: err.stack,
  });
  const safeInternalMessage = process.env.NODE_ENV === 'production'
    ? 'An unexpected internal error occurred'
    : ((err as any).message || 'An unexpected error occurred');
  res.status(500).json({
    success: false,
    errors: [{ code: 'INTERNAL_ERROR', message: safeInternalMessage }],
  });
}

/**
 * Our multer fileFilter callbacks reject with a plain Error, which multer
 * forwards untouched — so it is matched on the message the filters produce.
 */
function isFileFilterRejection(err: Error): boolean {
  return /^Only .+ (are|is) allowed$/i.test(err.message);
}

/**
 * Re-export the canonical generic Promise.resolve()-based asyncHandler (handles both
 * async rejections and synchronous throws uniformly).
 */
export { asyncHandler } from './asyncHandler';
export * from './validateRequest';
export { tenantContextMiddleware } from './tenantContext';
export { propertyAccessGuard, createPropertyAccessGuard, getUserPropertyScope, getUserFloorScope } from './propertyAccessGuard';
