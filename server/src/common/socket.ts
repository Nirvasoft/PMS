import { Server as HttpServer } from 'http';
import { Server as SocketServer, Socket } from 'socket.io';
import { prisma } from './database';
import { tokenService } from '../modules/auth/services/token.service';
import { ipPolicyService } from '../modules/auth/services/ip-policy.service';
import { auditService, AuthEventType } from '../modules/auth/services/audit.service';
import { logger } from './logger';

let io: SocketServer | null = null;

const PORTAL_ONLY_ROLES = new Set([
  'tenant',
  'resident',
  'portal_user',
  'portal_tenant',
  'portal_resident',
]);

export function isPortalOnlyRoles(roles?: string[] | null): boolean {
  const normalized = (roles || []).map((r) => String(r).trim().toLowerCase().replace(/\s+/g, '_'));
  return normalized.length === 0 || normalized.every((r) => PORTAL_ONLY_ROLES.has(r));
}

function extractSocketIp(socket: Socket): string {
  const trustProxy =
    process.env.TRUST_PROXY_HOPS !== undefined
      ? Number(process.env.TRUST_PROXY_HOPS) > 0
      : process.env.NODE_ENV === 'production';

  const headers = socket.handshake.headers;
  let raw: string;
  if (trustProxy) {
    raw =
      (process.env.TRUST_CLOUDFLARE_HEADER === 'true' && typeof headers['cf-connecting-ip'] === 'string'
        ? headers['cf-connecting-ip'].trim()
        : '') ||
      (typeof headers['x-forwarded-for'] === 'string' && headers['x-forwarded-for'].split(',')[0]?.trim()) ||
      socket.handshake.address ||
      '0.0.0.0';
  } else {
    raw = socket.handshake.address || '0.0.0.0';
  }
  return ipPolicyService.normalizeIp(raw);
}

export function initSocketIO(httpServer: HttpServer, frontendUrl: string): SocketServer {
  io = new SocketServer(httpServer, {
    cors: {
      origin: frontendUrl,
      credentials: true,
      methods: ['GET', 'POST'],
    },
    path: '/socket.io',
  });

  io.use(async (socket: Socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error('No token'));
      const payload = await tokenService.verifyAccessToken(token);

      // Enforce token blacklist, session revocation, and screen lock on WebSocket connections
      if (payload.jti && (await tokenService.isAccessTokenBlacklisted(payload.jti))) {
        return next(new Error('TOKEN_REVOKED'));
      }
      if (payload.sessionId && (await tokenService.isSessionRevoked(payload.sessionId))) {
        return next(new Error('SESSION_REVOKED'));
      }
      if (payload.sessionId && (await tokenService.isSessionLocked(payload.sessionId))) {
        return next(new Error('SESSION_LOCKED'));
      }

      const user = await prisma.user.findFirst({
        where: { id: payload.sub, companyId: payload.companyId, deletedAt: null },
        select: { isActive: true, lockedUntil: true },
      });
      if (!user || !user.isActive || (user.lockedUntil && user.lockedUntil > new Date())) {
        return next(new Error('ACCOUNT_INACTIVE'));
      }

      const ipAddress = extractSocketIp(socket);
      const allowed = await ipPolicyService.checkIp(payload.companyId, payload.sub, ipAddress);
      if (!allowed) {
        return next(new Error('IP_BLOCKED'));
      }
      socket.data.userId = payload.sub;
      socket.data.companyId = payload.companyId;
      socket.data.sessionId = payload.sessionId;
      socket.data.isPortalOnly = isPortalOnlyRoles(payload.roles);
      socket.data.ipAddress = ipAddress;
      socket.data.deviceFingerprint =
        typeof socket.handshake.auth?.deviceFingerprint === 'string'
          ? socket.handshake.auth.deviceFingerprint.trim()
          : '';
      socket.data.userAgent =
        (typeof socket.handshake.headers['user-agent'] === 'string' && socket.handshake.headers['user-agent']) ||
        'unknown';
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    const companyId = socket.data.companyId as string;
    // Join personal room for targeted notifications
    socket.join(`user:${userId}`);
    // Join company room for org-wide controls (e.g. IP-policy kick) and staff-only room for internal operational events
    if (companyId) {
      socket.join(`company:${companyId}`);
      if (!socket.data.isPortalOnly) {
        socket.join(`company:${companyId}:staff`);
      }
    }
    logger.info(`WS connected: user=${userId} company=${companyId} socket=${socket.id}`);

    socket.on('disconnect', () => {
      logger.info(`WS disconnected: user=${userId} socket=${socket.id}`);
    });
  });

  logger.info('Socket.IO initialized');
  return io;
}

/** Emit a real-time in-app notification to a specific user */
export function emitNotification(userId: string, payload: {
  id: string;
  title: string;
  body: string;
  icon?: string;
  actionUrl?: string | null;
}) {
  if (!io) return;
  io.to(`user:${userId}`).emit('notification', payload);
}

/** Emit a real-time event to all connected sessions of a specific user */
export function emitToUser(userId: string, event: string, data: unknown) {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, data);
}

/** Emit an event to all connected users of a company */
export function emitToCompany(companyId: string, event: string, data: unknown) {
  if (!io) return;
  io.to(`company:${companyId}`).emit(event, data);
}

/** Emit an operational event ONLY to connected staff users of a company (excludes Tenant/Resident portal accounts) */
export function emitToCompanyStaff(companyId: string, event: string, data: unknown) {
  if (!io) return;
  io.to(`company:${companyId}:staff`).emit(event, data);
}

/**
 * Immediately force-logout and disconnect all active Socket.IO sessions in a company
 * whose IP address is now blocked by the company's IP policy.
 */
export async function enforceCompanyIpPolicyOnSockets(companyId: string): Promise<number> {
  if (!io) return 0;
  let kicked = 0;
  try {
    const sockets = await io.in(`company:${companyId}`).fetchSockets();
    for (const sock of sockets) {
      const ipAddress = (sock.data.ipAddress as string) || '';
      const userId = (sock.data.userId as string) || null;
      const sessionId = (sock.data.sessionId as string) || null;
      if (!ipAddress) continue;

      const allowed = await ipPolicyService.checkIp(companyId, userId, ipAddress);
      if (!allowed) {
        kicked++;
        if (userId && sessionId) {
          await tokenService.revokeSessionByFamily(userId, sessionId, 'ip_blocked').catch(() => {});
        }
        await auditService
          .log({
            userId,
            companyId,
            eventType: AuthEventType.IP_BLOCKED,
            status: 'failure',
            context: {
              ipAddress,
              userAgent: (sock.data.userAgent as string) || 'unknown',
            },
            metadata: { action: 'realtime_force_logout' },
          })
          .catch(() => {});

        sock.emit('auth:force-logout', {
          code: 'IP_BLOCKED',
          message: 'Access from your IP address has been blocked by an administrator.',
        });
        setTimeout(() => {
          sock.disconnect(true);
        }, 150);
      }
    }
  } catch (err) {
    logger.warn('Failed to enforce IP policy on active sockets', { error: (err as Error).message });
  }
  return kicked;
}

/**
 * Immediately force-logout and disconnect sockets belonging to specific revoked devices/sessions of a user.
 */
export async function forceLogoutDeviceSockets(
  userId: string,
  options: { fingerprints?: string[]; sessionIds?: string[]; message?: string },
): Promise<number> {
  if (!io) return 0;
  const fpSet = new Set((options.fingerprints || []).filter(Boolean));
  const sessSet = new Set((options.sessionIds || []).filter(Boolean));
  if (fpSet.size === 0 && sessSet.size === 0) return 0;

  let kicked = 0;
  try {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    for (const sock of sockets) {
      const sockFp = (sock.data.deviceFingerprint as string) || '';
      const sockSess = (sock.data.sessionId as string) || '';
      if ((sockFp && fpSet.has(sockFp)) || (sockSess && sessSet.has(sockSess))) {
        kicked++;
        sock.emit('auth:force-logout', {
          code: 'DEVICE_REVOKED',
          message: options.message || 'This device has been signed out from another session.',
        });
        setTimeout(() => {
          sock.disconnect(true);
        }, 150);
      }
    }
  } catch (err) {
    logger.warn('Failed to force-logout revoked device sockets', { error: (err as Error).message });
  }
  return kicked;
}

/**
 * Immediately force-logout and disconnect ALL active sockets of a specific user (e.g., on account lockout).
 */
export async function forceLogoutUserSockets(
  userId: string,
  code: string,
  message: string,
): Promise<number> {
  if (!io) return 0;
  let kicked = 0;
  try {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    for (const sock of sockets) {
      kicked++;
      sock.emit('auth:force-logout', { code, message });
      setTimeout(() => {
        sock.disconnect(true);
      }, 150);
    }
  } catch (err) {
    logger.warn('Failed to force-logout user sockets', { error: (err as Error).message });
  }
  return kicked;
}

/** Cleanly close Socket.IO and disconnect active clients during graceful server shutdown. */
export async function closeSocketIO(): Promise<void> {
  if (!io) return;
  const server = io;
  io = null;
  await new Promise<void>((resolve) => {
    server.close(() => {
      logger.info('Socket.IO closed cleanly');
      resolve();
    });
  });
}

export { io };
