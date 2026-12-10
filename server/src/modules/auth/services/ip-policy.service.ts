import net from 'net';
import { prisma } from '../../../common/database';

export class IpPolicyService {
  /**
   * Check if an IP address is allowed based on company + user policies.
   * Returns true if allowed, false if blocked.
   */
  async checkIp(companyId: string, userId: string | null, ipAddress: string): Promise<boolean> {
    const policies = await prisma.ipPolicy.findMany({
      where: {
        companyId,
        isActive: true,
        OR: [{ userId: null }, ...(userId ? [{ userId }] : [])],
      },
    });

    if (policies.length === 0) return true; // no restrictions

    const denyRules = policies.filter((p) => p.policyType === 'deny');
    const allowRules = policies.filter((p) => p.policyType === 'allow');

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
    return prisma.ipPolicy.create({ data });
  }

  async togglePolicy(id: string, companyId: string, isActive: boolean) {
    const existing = await prisma.ipPolicy.findFirst({ where: { id, companyId } });
    if (!existing) return null;
    return prisma.ipPolicy.update({
      where: { id },
      data: { isActive },
    });
  }

  async deletePolicy(id: string, companyId: string) {
    return prisma.ipPolicy.deleteMany({ where: { id, companyId } });
  }
}

export const ipPolicyService = new IpPolicyService();
