import { io, type Socket } from 'socket.io-client';
import { getDeviceFingerprint } from './deviceFingerprint';

/**
 * Shared singleton ref-counted Socket.IO connection manager.
 *
 * Eliminates duplicate WebSocket connections between `useRealtimeNotifications`
 * and `useMaintenanceSocket`, and updates `socket.auth` in-place when access
 * tokens rotate so token refresh never triggers a reconnection storm.
 */
let sharedSocket: Socket | null = null;
let refCount = 0;
let latestToken: string | null = null;

function buildAuth(token: string) {
  return {
    token,
    deviceFingerprint: getDeviceFingerprint(),
  };
}

export function acquireSharedSocket(token: string): Socket {
  latestToken = token;
  if (!sharedSocket) {
    sharedSocket = io({
      auth: buildAuth(token),
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
  } else {
    sharedSocket.auth = buildAuth(token);
    if (!sharedSocket.connected) {
      sharedSocket.connect();
    }
  }
  refCount += 1;
  return sharedSocket;
}

export function updateSharedSocketToken(token: string | null): void {
  latestToken = token;
  if (!token) {
    disconnectSharedSocket();
    return;
  }
  if (sharedSocket) {
    sharedSocket.auth = buildAuth(token);
    if (!sharedSocket.connected) {
      sharedSocket.connect();
    }
  }
}

export function releaseSharedSocket(): void {
  refCount = Math.max(0, refCount - 1);
  if (refCount === 0 && sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}

export function disconnectSharedSocket(): void {
  refCount = 0;
  latestToken = null;
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}

export function getLatestSocketToken(): string | null {
  return latestToken;
}
