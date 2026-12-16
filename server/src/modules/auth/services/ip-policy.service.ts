import net from 'net';
import { prisma } from '../../../common/database';
import { tokenService } from './token.service';

interface CachedIpPolicy {
  id: string;
  userId: string | null;
  policyType: string;
  cidr: string;
  isActive: boolean;
}

const POLICY_CACHE_TTL_MS = 30_000;

export class IpPolicyService {
  private companyCache = new Map<string, { policies: CachedIpPolicy[]; expiresAt: number }>();

  invalidateCompanyCache(companyId: string): void {
    this.companyCache.delete(companyId);
  }

  private async getCompanyPoliciesCached(companyId: string): Promise<CachedIpPolicy[]> {
    const now = Date.now();
    const cached = this.companyCache.get(companyId);
    if (cached && cached.expiresAt > now) {
      return cached.policies;
    }
    const policies = await prisma.ipPolicy.findMany({
      where: { companyId },
      select: { id: true, userId: true, policyType: true, cidr: true, isActive: true },
    });
    this.companyCache.set(companyId, { policies, expiresAt: now + POLICY_CACHE_TTL_MS });
    return policies;
  }

  /** Evaluate an arbitrary list of policies against a user + IP address */
  private evaluatePolicies(
    policies: Array<{ userId: string | null; policyType: string; cidr: string; isActive: boolean }>,
    userId: string | null,
    ipAddress: string,
  ): boolean {
    const applicable = policies.filter(
      (p) => p.isActive && (p.userId === null || (userId !== null && p.userId === userId)),
    );
    if (applicable.length === 0) return true;

    const denyRules = applicable.filter((p) => p.policyType === 'deny');
    const allowRules = applicable.filter((p) => p.policyType === 'allow');

    // Deny rules take priority
    for (const rule of denyRules) {
      if (this.ipInCidr(ipAddress, rule.cidr)) return false;
    }

    // If allow rules exist, IP must match at least one
    if (allowRules.length > 0) {
      return allowRules.some((rule) => this.ipInCidr(ipAddress, rule.cidr));
    }

    return true;
  }

  /**
   * Check if an IP address is allowed based on company + user policies.
   * Returns true if allowed, false if blocked.
   */
  async checkIp(companyId: string, userId: string | null, ipAddress: string): Promise<boolean> {
    const policies = await this.getCompanyPoliciesCached(companyId);
    return this.evaluatePolicies(policies, userId, ipAddress);
  }

  /**
   * Simulate a pending create / toggle / delete change and check whether it would block the given IP.
   * Used to prevent administrators from accidentally locking out their own current IP.
   */
  async wouldBlockIp(
    companyId: string,
    userId: string | null,
    ipAddress: string,
    change:
      | { mode: 'create'; policyType: 'allow' | 'deny'; cidr: string; userId?: string | null; isActive?: boolean }
      | { mode: 'toggle'; id: string; isActive: boolean }
      | { mode: 'delete'; id: string },
  ): Promise<boolean> {
    const current = await prisma.ipPolicy.findMany({
      where: { companyId },
      select: { id: true, userId: true, policyType: true, cidr: true, isActive: true },
    });

    let simulated = [...current];
    if (change.mode === 'create') {
      simulated.push({
        id: '__candidate__',
        userId: change.userId ?? null,
        policyType: change.policyType,
        cidr: change.cidr,
        isActive: change.isActive ?? true,
      });
    } else if (change.mode === 'toggle') {
      simulated = simulated.map((p) => (p.id === change.id ? { ...p, isActive: change.isActive } : p));
    } else if (change.mode === 'delete') {
      simulated = simulated.filter((p) => p.id !== change.id);
    }

    return !this.evaluatePolicies(simulated, userId, ipAddress);
  }

  /**
   * Revoke all active refresh token sessions in a company whose last IP is now blocked by policy.
   */
  async revokeBlockedSessions(companyId: string): Promise<number> {
    this.invalidateCompanyCache(companyId);
    const activeTokens = await prisma.refreshToken.findMany({
      where: {
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { companyId },
      },
      select: { userId: true, family: true, ipAddress: true, deviceId: true },
    });

    const deviceIds = activeTokens
      .filter((t) => !t.ipAddress && t.deviceId)
      .map((t) => t.deviceId as string);
    const deviceIpMap = new Map<string, string>();
    if (deviceIds.length > 0) {
      const devices = await prisma.userDevice.findMany({
        where: { id: { in: deviceIds } },
        select: { id: true, lastIp: true },
      });
      for (const d of devices) {
        if (d.lastIp) deviceIpMap.set(d.id, d.lastIp);
      }
    }

    const revokedFamilies = new Set<string>();
    for (const rt of activeTokens) {
      const candidateIp = rt.ipAddress || (rt.deviceId ? deviceIpMap.get(rt.deviceId) : undefined);
      if (!candidateIp) continue;
      const key = `${rt.userId}:${rt.family}`;
      if (revokedFamilies.has(key)) continue;
      const allowed = await this.checkIp(companyId, rt.userId, candidateIp);
      if (!allowed) {
        revokedFamilies.add(key);
        await tokenService.revokeSessionByFamily(rt.userId, rt.family, 'ip_blocked');
      }
    }

    return revokedFamilies.size;
  }

  /** Normalize loopback and IPv4-mapped IPv6 addresses to match requestContextMiddleware */
  normalizeIp(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed === '::1' || trimmed === '0:0:0:0:0:0:0:1') return '127.0.0.1';
    if (/^::ffff:/i.test(trimmed)) return trimmed.slice(7);
    return trimmed;
  }

  /** CIDR & single-IP match — supports IPv4 (/0–/32), IPv6 (/0–/128), ::1, and ::ffff: mapped IPs */
  private ipInCidr(ip: string, cidr: string): boolean {
    const cleanIp = this.normalizeIp(ip);
    const ipVer = net.isIP(cleanIp);
    if (ipVer === 0) return false;

    const trimmedCidr = cidr.trim();
    if (!trimmedCidr.includes('/')) {
      const cleanTarget = this.normalizeIp(trimmedCidr);
      const targetVer = net.isIP(cleanTarget);
      if (ipVer !== targetVer) return false;
      if (ipVer === 4) return cleanIp === cleanTarget;
      return this.ipv6ToBigInt(cleanIp) === this.ipv6ToBigInt(cleanTarget);
    }

    const [rawRange, bitsStr] = trimmedCidr.split('/');
    if (!/^\d+$/.test(bitsStr)) return false;
    const cleanRange = this.normalizeIp(rawRange);
    const rangeVer = net.isIP(cleanRange);
    if (ipVer !== rangeVer) return false;

    const bits = parseInt(bitsStr, 10);
    if (ipVer === 4) {
      if (bits < 0 || bits > 32) return false;
      if (bits === 0) return true;
      const mask = bits === 32 ? 0xffffffff : (~((1 << (32 - bits)) - 1)) >>> 0;
      return (this.ipToNumber(cleanIp) & mask) === (this.ipToNumber(cleanRange) & mask);
    }

    if (bits < 0 || bits > 128) return false;
    if (bits === 0) return true;
    const shift = BigInt(128 - bits);
    return (this.ipv6ToBigInt(cleanIp) >> shift) === (this.ipv6ToBigInt(cleanRange) >> shift);
  }

  private ipToNumber(ip: string): number {
    return ip.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0;
  }

  private ipv6ToBigInt(ip: string): bigint {
    const [leftRaw, rightRaw] = ip.split('::');
    const left = leftRaw ? leftRaw.split(':').filter(Boolean) : [];
    const right = rightRaw !== undefined ? rightRaw.split(':').filter(Boolean) : [];
    const expandParts = (parts: string[]): number[] => {
      const out: number[] = [];
      for (const p of parts) {
        if (p.includes('.')) {
          const n = this.ipToNumber(p);
          out.push((n >>> 16) & 0xffff, n & 0xffff);
        } else {
          out.push(parseInt(p, 16));
        }
      }
      return out;
    };
    const lNums = expandParts(left);
    const rNums = expandParts(right);
    const missing = Math.max(0, 8 - lNums.length - rNums.length);
    const full = [...lNums, ...new Array<number>(missing).fill(0), ...rNums];
    return full.reduce((acc, part) => (acc << 16n) | BigInt(part & 0xffff), 0n);
  }

  async getPolicies(companyId: string) {
    return prisma.ipPolicy.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createPolicy(data: {
    companyId: string;
    userId?: string;
    policyType: 'allow' | 'deny';
    cidr: string;
    description?: string;
    isActive?: boolean;
    createdBy: string;
  }) {
    const created = await prisma.ipPolicy.create({ data });
    this.invalidateCompanyCache(data.companyId);
    return created;
  }

  async togglePolicy(id: string, companyId: string, isActive: boolean) {
    const existing = await prisma.ipPolicy.findFirst({ where: { id, companyId } });
    if (!existing) return null;
    const updated = await prisma.ipPolicy.update({
      where: { id },
      data: { isActive },
    });
    this.invalidateCompanyCache(companyId);
    return updated;
  }

  async deletePolicy(id: string, companyId: string) {
    const deleted = await prisma.ipPolicy.deleteMany({ where: { id, companyId } });
    this.invalidateCompanyCache(companyId);
    return deleted;
  }
}

export const ipPolicyService = new IpPolicyService();
