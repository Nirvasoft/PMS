import { Server as HttpServer } from 'http';
import { Server as SocketServer, Socket } from 'socket.io';
import { tokenService } from '../modules/auth/services/token.service';
import { ipPolicyService } from '../modules/auth/services/ip-policy.service';
import { auditService, AuthEventType } from '../modules/auth/services/audit.service';
import { getCurrentOrgId, runWithDatabase } from './database';
import { logger } from './logger';

let io: SocketServer | null = null;

function userRoom(userId: string, orgId?: string | null): string {
  return `org:${orgId || 'default'}:user:${userId}`;
}

function companyRoom(companyId: string, orgId?: string | null): string {
  return `org:${orgId || 'default'}:company:${companyId}`;
}

function extractSocketIp(socket: Socket): string {
  const headers = socket.handshake.headers;
  const raw =
    (typeof headers['cf-connecting-ip'] === 'string' && headers['cf-connecting-ip'].trim()) ||
    (typeof headers['x-real-ip'] === 'string' && headers['x-real-ip'].trim()) ||
    (typeof headers['x-forwarded-for'] === 'string' && headers['x-forwarded-for'].split(',')[0]?.trim()) ||
    socket.handshake.address ||
    '0.0.0.0';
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
      const orgId = payload.orgId || null;
      const ipAddress = extractSocketIp(socket);
      const allowed = await runWithDatabase(orgId, () =>
        ipPolicyService.checkIp(payload.companyId, payload.sub, ipAddress),
      );
      if (!allowed) {
        return next(new Error('IP_BLOCKED'));
      }
      socket.data.userId = payload.sub;
      socket.data.companyId = payload.companyId;
      socket.data.orgId = orgId;
      socket.data.sessionId = payload.sessionId;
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
    const orgId = (socket.data.orgId as string | null) || null;
    // Join org-scoped personal & company rooms so multi-DB tenants never cross-receive events
    socket.join(userRoom(userId, orgId));
    if (companyId) socket.join(companyRoom(companyId, orgId));
    logger.info(`WS connected: org=${orgId || 'default'} user=${userId} company=${companyId} socket=${socket.id}`);

    socket.on('disconnect', () => {
      logger.info(`WS disconnected: org=${orgId || 'default'} user=${userId} socket=${socket.id}`);
    });
  });

  logger.info('Socket.IO initialized');
  return io;
}

/** Emit a real-time in-app notification to a specific user in the active org database */
export function emitNotification(userId: string, payload: {
  id: string;
  title: string;
  body: string;
  icon?: string;
  actionUrl?: string | null;
}) {
  if (!io) return;
  io.to(userRoom(userId, getCurrentOrgId())).emit('notification', payload);
}

/** Emit a real-time event to all connected sessions of a specific user in the active org database */
export function emitToUser(userId: string, event: string, data: unknown) {
  if (!io) return;
  io.to(userRoom(userId, getCurrentOrgId())).emit(event, data);
}

/** Emit an event to all connected users of a company in the active org database */
export function emitToCompany(companyId: string, event: string, data: unknown) {
  if (!io) return;
  io.to(companyRoom(companyId, getCurrentOrgId())).emit(event, data);
}

/**
 * Immediately force-logout and disconnect all active Socket.IO sessions in a company
 * whose IP address is now blocked by the company's IP policy.
 */
export async function enforceCompanyIpPolicyOnSockets(companyId: string): Promise<number> {
  if (!io) return 0;
  let kicked = 0;
  try {
    const sockets = await io.in(companyRoom(companyId, getCurrentOrgId())).fetchSockets();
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
    const sockets = await io.in(userRoom(userId, getCurrentOrgId())).fetchSockets();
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
    const sockets = await io.in(userRoom(userId, getCurrentOrgId())).fetchSockets();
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

export { io };
