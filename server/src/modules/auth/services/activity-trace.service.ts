import UAParser from 'ua-parser-js';
import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';
import { detectServerAutomationSignals } from '../helpers/automation-detector';

export type ActivityTraceEventType =
  | 'login'
  | 'logout'
  | 'page_view'
  | 'search'
  | 'click'
  | 'form_submit'
  | 'api_create'
  | 'api_update'
  | 'api_delete'
  | 'api_action';

export interface IncomingTraceEvent {
  eventType: ActivityTraceEventType;
  module?: string;
  path?: string;
  label: string;
  detail?: Record<string, unknown>;
  status?: 'success' | 'failure';
  timestamp?: string;
}

const VALID_EVENT_TYPES = new Set<string>([
  'login',
  'logout',
  'page_view',
  'search',
  'click',
  'form_submit',
  'api_create',
  'api_update',
  'api_delete',
  'api_action',
]);

// Short in-memory cache so we don't query UserDevice on every single trace call
const deviceResolveCache = new Map<
  string,
  { deviceId: string | null; deviceName: string; expiresAt: number }
>();

function parseFallbackDeviceName(userAgent?: string): string {
  if (!userAgent) return 'Unknown Device';
  const ua = new UAParser.UAParser(userAgent);
  const browser = ua.getBrowser().name || 'Browser';
  const os = ua.getOS().name || 'Unknown OS';
  return `${browser} on ${os}`;
}

export function inferModuleFromPath(rawPath: string): string {
  const clean = rawPath.replace(/^\/api\/v1\//, '').replace(/^\/admin\//, '').replace(/^\/+/, '');
  const seg = (clean.split('/')[0] || '').toLowerCase();
  const map: Record<string, string> = {
    auth: 'Security',
    settings: 'Security',
    users: 'Users',
    roles: 'Roles',
    properties: 'Properties',
    units: 'Units',
    tenants: 'Tenants',
    leases: 'Leases',
    'lease-templates': 'Leases',
    billing: 'Billing',
    ar: 'Receivables (AR)',
    ap: 'Payables (AP)',
    gl: 'General Ledger',
    banking: 'Banking',
    reports: 'Reports',
    mall: 'Shopping Mall',
    maintenance: 'Maintenance',
    facility: 'Facility',
    inventory: 'Inventory',
    housekeeping: 'Housekeeping',
    security: 'Site Security',
    parking: 'Parking',
    documents: 'Documents',
    crm: 'CRM',
    integrations: 'Integrations',
    workflows: 'Workflows',
    company: 'Company',
    dashboard: 'Dashboard',
  };
  return map[seg] || (seg ? seg.charAt(0).toUpperCase() + seg.slice(1) : 'System');
}

function summarizeApiAction(method: string, path: string): {
  eventType: ActivityTraceEventType;
  module: string;
  label: string;
} {
  const cleanPath = path.split('?')[0];
  const module = inferModuleFromPath(cleanPath);
  const upper = method.toUpperCase();
  const segments = cleanPath
    .replace(/^\/api\/v1\//, '')
    .split('/')
    .filter((s) => s && !/^[0-9a-f-]{20,}$/i.test(s) && !/^\d+$/.test(s));
  const tail = segments[segments.length - 1] || module.toLowerCase();
  const readableTail = tail.replace(/[-_]/g, ' ');

  if (upper === 'DELETE') {
    return { eventType: 'api_delete', module, label: `Deleted ${readableTail}` };
  }
  if (upper === 'PUT' || upper === 'PATCH') {
    return { eventType: 'api_update', module, label: `Updated ${readableTail}` };
  }
  if (['activate', 'terminate', 'cancel', 'reverse', 'approve', 'reject', 'renew', 'lock', 'unlock', 'revoke'].includes(tail.toLowerCase())) {
    const verb = tail.charAt(0).toUpperCase() + tail.slice(1).toLowerCase();
    return { eventType: 'api_action', module, label: `${verb} (${module})` };
  }
  return { eventType: 'api_create', module, label: `Created / Submitted ${readableTail}` };
}

class ActivityTraceService {
  async resolveDevice(
    userId: string,
    sessionId?: string | null,
    fingerprint?: string | null,
    userAgent?: string | null,
  ): Promise<{ deviceId: string | null; deviceName: string }> {
    const cleanFp = (fingerprint || '').trim();
    const cacheKey = `${userId}:${cleanFp || sessionId || 'ua'}`;
    const cached = deviceResolveCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { deviceId: cached.deviceId, deviceName: cached.deviceName };
    }

    let deviceId: string | null = null;
    let deviceName: string | null = null;

    try {
      if (cleanFp) {
        const dev = await prisma.userDevice.findUnique({
          where: { uq_device_fingerprint_user: { fingerprint: cleanFp, userId } },
          select: { id: true, deviceName: true },
        });
        if (dev) {
          deviceId = dev.id;
          deviceName = dev.deviceName;
        }
      }
      if (!deviceId && sessionId) {
        const token = await prisma.refreshToken.findFirst({
          where: { userId, family: sessionId, deviceId: { not: null } },
          orderBy: { issuedAt: 'desc' },
          select: { deviceId: true },
        });
        if (token?.deviceId) {
          const dev = await prisma.userDevice.findUnique({
            where: { id: token.deviceId },
            select: { id: true, deviceName: true },
          });
          if (dev) {
            deviceId = dev.id;
            deviceName = dev.deviceName;
          }
        }
      }
    } catch {
      // Fallback to UA name if lookup fails
    }

    const resolvedName = (deviceName || '').trim() || parseFallbackDeviceName(userAgent || undefined);
    deviceResolveCache.set(cacheKey, {
      deviceId,
      deviceName: resolvedName,
      expiresAt: Date.now() + 60_000,
    });
    if (deviceResolveCache.size > 2000) {
      deviceResolveCache.clear();
    }
    return { deviceId, deviceName: resolvedName };
  }

  async recordBatch(params: {
    companyId: string;
    userId: string;
    sessionId?: string | null;
    fingerprint?: string | null;
    userAgent?: string | null;
    ipAddress?: string | null;
    events: IncomingTraceEvent[];
  }): Promise<number> {
    const safeEvents = (params.events || []).slice(0, 50).filter((e) => e && typeof e.label === 'string' && e.label.trim());
    if (safeEvents.length === 0) return 0;

    const { deviceId, deviceName } = await this.resolveDevice(
      params.userId,
      params.sessionId,
      params.fingerprint,
      params.userAgent,
    );

    const rows = safeEvents.map((e) => {
      const eventType = VALID_EVENT_TYPES.has(e.eventType) ? e.eventType : 'click';
      const ts = e.timestamp ? new Date(e.timestamp) : new Date();
      const validDate = !isNaN(ts.getTime()) ? ts : new Date();
      const rawDetail = (e.detail && typeof e.detail === 'object' ? { ...e.detail } : {}) as Record<string, unknown>;
      const signals = detectServerAutomationSignals(params.userAgent, rawDetail.automationSignals);
      if (signals.length > 0) {
        rawDetail.automationSuspected = true;
        rawDetail.automationSignals = signals;
      }
      return {
        companyId: params.companyId,
        userId: params.userId,
        sessionId: params.sessionId || null,
        deviceId,
        deviceName,
        ipAddress: params.ipAddress || null,
        eventType,
        module: (e.module || (e.path ? inferModuleFromPath(e.path) : 'App')).slice(0, 60),
        path: e.path ? String(e.path).slice(0, 300) : null,
        label: e.label.trim().slice(0, 255),
        detail: (Object.keys(rawDetail).length > 0 ? rawDetail : undefined) as any,
        status: e.status === 'failure' ? 'failure' : 'success',
        createdAt: validDate,
      };
    });

    const result = await prisma.userActivityTrace.createMany({ data: rows });
    return result.count;
  }

  recordSingleFireAndForget(params: {
    companyId: string;
    userId: string;
    sessionId?: string | null;
    fingerprint?: string | null;
    userAgent?: string | null;
    ipAddress?: string | null;
    eventType: ActivityTraceEventType;
    module?: string;
    path?: string;
    label: string;
    detail?: Record<string, unknown>;
    status?: 'success' | 'failure';
  }): void {
    void this.recordBatch({
      companyId: params.companyId,
      userId: params.userId,
      sessionId: params.sessionId,
      fingerprint: params.fingerprint,
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      events: [
        {
          eventType: params.eventType,
          module: params.module,
          path: params.path,
          label: params.label,
          detail: params.detail,
          status: params.status,
        },
      ],
    }).catch((err) => {
      logger.warn('Activity trace write warning', { error: (err as Error).message });
    });
  }

  recordApiRequest(params: {
    companyId: string;
    userId: string;
    sessionId?: string | null;
    fingerprint?: string | null;
    userAgent?: string | null;
    ipAddress?: string | null;
    method: string;
    path: string;
    statusCode: number;
  }): void {
    const cleanPath = params.path.split('?')[0];
    // Skip high-frequency / self-referential auth endpoints
    if (
      cleanPath.includes('/auth/activity-trace') ||
      cleanPath.includes('/auth/refresh') ||
      cleanPath.includes('/auth/session/status') ||
      cleanPath.includes('/auth/login') ||
      cleanPath.includes('/auth/logout')
    ) {
      return;
    }
    const summary = summarizeApiAction(params.method, cleanPath);
    this.recordSingleFireAndForget({
      companyId: params.companyId,
      userId: params.userId,
      sessionId: params.sessionId,
      fingerprint: params.fingerprint,
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      eventType: summary.eventType,
      module: summary.module,
      path: cleanPath,
      label: summary.label,
      status: params.statusCode >= 400 ? 'failure' : 'success',
      detail: {
        method: params.method.toUpperCase(),
        statusCode: params.statusCode,
        endpoint: cleanPath,
      },
    });
  }

  async getSessions(
    companyId: string,
    params: {
      days?: number;
      from?: Date;
      to?: Date;
      userId?: string;
      search?: string;
      eventType?: string;
      limit?: number;
      currentUserId?: string;
      currentSessionId?: string;
      currentFingerprint?: string;
    },
  ) {
    const days = Math.min(Math.max(params.days ?? 7, 1), 30);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const limit = Math.min(Math.max(params.limit ?? 40, 1), 100);

    const createdAtFilter: Record<string, Date> = {};
    if (params.from || params.to) {
      if (params.from) createdAtFilter.gte = params.from;
      if (params.to) createdAtFilter.lte = params.to;
    } else {
      createdAtFilter.gte = since;
    }

    const where: Record<string, unknown> = {
      companyId,
      createdAt: createdAtFilter,
    };
    if (params.userId) where.userId = params.userId;
    if (params.eventType && params.eventType !== 'all') {
      if (params.eventType === 'api') {
        where.eventType = { in: ['api_create', 'api_update', 'api_delete', 'api_action'] };
      } else if (params.eventType === 'auth') {
        where.eventType = { in: ['login', 'logout'] };
      } else if (params.eventType === 'interaction') {
        where.eventType = { in: ['click', 'form_submit'] };
      } else {
        where.eventType = params.eventType;
      }
    }

    // Fetch recent traces (bounded) and group into user+session cards
    const recentTraces = await prisma.userActivityTrace.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 3000,
      select: {
        userId: true,
        sessionId: true,
        deviceId: true,
        deviceName: true,
        ipAddress: true,
        eventType: true,
        module: true,
        label: true,
        detail: true,
        createdAt: true,
      },
    });

    const userIds = Array.from(new Set(recentTraces.map((t) => t.userId)));
    const deviceIds = Array.from(new Set(recentTraces.map((t) => t.deviceId).filter((id): id is string => Boolean(id))));
    const [users, devices] = await Promise.all([
      userIds.length > 0
        ? prisma.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          })
        : Promise.resolve([]),
      deviceIds.length > 0
        ? prisma.userDevice.findMany({
            where: { id: { in: deviceIds } },
            select: { id: true, deviceName: true },
          })
        : Promise.resolve([]),
    ]);
    const currentDeviceNameById = new Map(devices.map((d) => [d.id, d.deviceName]));

    let currentDeviceId: string | null = null;
    if (params.currentUserId && params.currentFingerprint) {
      const curDev = await prisma.userDevice.findUnique({
        where: {
          uq_device_fingerprint_user: {
            fingerprint: params.currentFingerprint,
            userId: params.currentUserId,
          },
        },
        select: { id: true },
      });
      currentDeviceId = curDev?.id ?? null;
    }
    const userMap = new Map(
      users.map((u) => {
        const fullName = u.profile ? `${u.profile.firstName} ${u.profile.lastName}`.trim() : '';
        return [u.id, { id: u.id, email: u.email, fullName: fullName || u.email }];
      }),
    );

    const sessionMap = new Map<
      string,
      {
        sessionKey: string;
        sessionId: string | null;
        userId: string;
        user: { id: string; email: string; fullName: string };
        deviceId: string | null;
        deviceName: string;
        ipAddress: string | null;
        eventCount: number;
        startedAt: Date;
        lastActivityAt: Date;
        lastLabel: string;
        modules: Set<string>;
        automationSignals: Set<string>;
        counts: { auth: number; page_view: number; search: number; click: number; api: number };
      }
    >();

    const searchQ = (params.search || '').trim().toLowerCase();

    for (const row of recentTraces) {
      const dayStr = row.createdAt.toISOString().slice(0, 10);
      const sessionKey = row.sessionId ? `sess:${row.sessionId}` : `user:${row.userId}:${dayStr}`;
      const uInfo = userMap.get(row.userId) || { id: row.userId, email: 'Unknown', fullName: 'Unknown User' };
      const devName =
        (row.deviceId ? currentDeviceNameById.get(row.deviceId) : undefined) ||
        row.deviceName ||
        'Unknown Device';

      let entry = sessionMap.get(sessionKey);
      if (!entry) {
        entry = {
          sessionKey,
          sessionId: row.sessionId,
          userId: row.userId,
          user: uInfo,
          deviceId: row.deviceId,
          deviceName: devName,
          ipAddress: row.ipAddress,
          eventCount: 0,
          startedAt: row.createdAt,
          lastActivityAt: row.createdAt,
          lastLabel: row.label,
          modules: new Set<string>(),
          automationSignals: new Set<string>(),
          counts: { auth: 0, page_view: 0, search: 0, click: 0, api: 0 },
        };
        sessionMap.set(sessionKey, entry);
      }

      entry.eventCount += 1;
      if (row.createdAt < entry.startedAt) entry.startedAt = row.createdAt;
      if (row.createdAt > entry.lastActivityAt) {
        entry.lastActivityAt = row.createdAt;
        entry.lastLabel = row.label;
      }
      if (row.deviceId && currentDeviceNameById.has(row.deviceId)) {
        entry.deviceId = row.deviceId;
        entry.deviceName = currentDeviceNameById.get(row.deviceId)!;
      } else if (!entry.deviceName || entry.deviceName === 'Unknown Device') {
        entry.deviceName = devName;
      }
      if (!entry.ipAddress && row.ipAddress) entry.ipAddress = row.ipAddress;
      if (row.module) entry.modules.add(row.module);
      const rowDetail = row.detail as Record<string, unknown> | null;
      if (rowDetail?.automationSuspected === true && Array.isArray(rowDetail.automationSignals)) {
        for (const sig of rowDetail.automationSignals) {
          if (typeof sig === 'string') entry.automationSignals.add(sig);
        }
      }

      if (row.eventType === 'login' || row.eventType === 'logout') entry.counts.auth += 1;
      else if (row.eventType === 'page_view') entry.counts.page_view += 1;
      else if (row.eventType === 'search') entry.counts.search += 1;
      else if (row.eventType === 'click' || row.eventType === 'form_submit') entry.counts.click += 1;
      else entry.counts.api += 1;
    }

    let list = Array.from(sessionMap.values()).sort(
      (a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime(),
    );

    if (searchQ) {
      list = list.filter(
        (s) =>
          s.user.fullName.toLowerCase().includes(searchQ) ||
          s.user.email.toLowerCase().includes(searchQ) ||
          s.deviceName.toLowerCase().includes(searchQ) ||
          (s.ipAddress || '').toLowerCase().includes(searchQ) ||
          s.lastLabel.toLowerCase().includes(searchQ) ||
          Array.from(s.modules).some((m) => m.toLowerCase().includes(searchQ)),
      );
    }

    return list.slice(0, limit).map((s) => ({
      sessionKey: s.sessionKey,
      sessionId: s.sessionId,
      userId: s.userId,
      user: s.user,
      deviceId: s.deviceId,
      deviceName: s.deviceName,
      ipAddress: s.ipAddress,
      eventCount: s.eventCount,
      startedAt: s.startedAt,
      lastActivityAt: s.lastActivityAt,
      lastLabel: s.lastLabel,
      modules: Array.from(s.modules).slice(0, 6),
      automationSuspected: s.automationSignals.size > 0,
      automationSignals: Array.from(s.automationSignals),
      isCurrentDevice: Boolean(
        (params.currentSessionId && s.sessionId === params.currentSessionId) ||
          (currentDeviceId && s.deviceId === currentDeviceId && s.userId === params.currentUserId),
      ),
      counts: s.counts,
    }));
  }

  async getTimeline(
    companyId: string,
    params: {
      sessionId?: string;
      userId?: string;
      days?: number;
      from?: Date;
      to?: Date;
      eventType?: string;
      search?: string;
      limit?: number;
    },
  ) {
    const days = Math.min(Math.max(params.days ?? 7, 1), 30);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const limit = Math.min(Math.max(params.limit ?? 300, 1), 500);

    const createdAtFilter: Record<string, Date> = {};
    if (params.from || params.to) {
      if (params.from) createdAtFilter.gte = params.from;
      if (params.to) createdAtFilter.lte = params.to;
    } else {
      createdAtFilter.gte = since;
    }

    const where: Record<string, unknown> = {
      companyId,
      createdAt: createdAtFilter,
    };
    if (params.sessionId) where.sessionId = params.sessionId;
    else if (params.userId) where.userId = params.userId;

    if (params.eventType && params.eventType !== 'all') {
      if (params.eventType === 'api') {
        where.eventType = { in: ['api_create', 'api_update', 'api_delete', 'api_action'] };
      } else if (params.eventType === 'auth') {
        where.eventType = { in: ['login', 'logout'] };
      } else if (params.eventType === 'interaction') {
        where.eventType = { in: ['click', 'form_submit'] };
      } else {
        where.eventType = params.eventType;
      }
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { label: { contains: q, mode: 'insensitive' } },
        { path: { contains: q, mode: 'insensitive' } },
        { module: { contains: q, mode: 'insensitive' } },
        { deviceName: { contains: q, mode: 'insensitive' } },
      ];
    }

    return prisma.userActivityTrace.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }
}

export const activityTraceService = new ActivityTraceService();
