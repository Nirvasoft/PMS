/**
 * Outbound URL & SSRF (Server-Side Request Forgery) Validator
 *
 * Blocks non-HTTP(S) schemes, cloud metadata endpoints (169.254.169.254),
 * and private/loopback/reserved IPv4 & IPv6 addresses after DNS resolution.
 *
 * Local vs Production behavior:
 *  - Cloud metadata (169.254.0.0/16) and non-HTTP schemes are ALWAYS blocked.
 *  - In production (NODE_ENV=production): ALL loopback, private, link-local,
 *    and CGNAT ranges are strictly blocked.
 *  - In local development (NODE_ENV!==production): loopback (`localhost`/`127.0.0.1`/`::1`)
 *    may be permitted when `allowLocalInDev: true` so local webhook/ERP testing works.
 */
import dns from 'dns/promises';
import net from 'net';
import { AppError } from './errors';

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const base = ipv4ToInt(baseIp);
  if (base === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

/**
 * Extracts embedded IPv4 from IPv4-mapped IPv6 (`::ffff:127.0.0.1` or `::ffff:7f00:0001`).
 */
function extractMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase().trim();
  if (!lower.startsWith('::ffff:')) return null;
  const tail = lower.slice(7);
  if (net.isIPv4(tail)) return tail;
  const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16);
    const lo = parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped4 = extractMappedIpv4(clean);
  if (mapped4) return isLoopbackIp(mapped4);
  if (clean === '::1') return true;
  const v4 = ipv4ToInt(clean);
  if (v4 !== null) return inCidr4(v4, '127.0.0.0', 8);
  return false;
}

export function isMetadataIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped4 = extractMappedIpv4(clean);
  if (mapped4) return isMetadataIp(mapped4);
  const v4 = ipv4ToInt(clean);
  if (v4 !== null) return inCidr4(v4, '169.254.0.0', 16);
  // AWS IPv6 IMDS fd00:ec2::254
  if (clean === 'fd00:ec2::254') return true;
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped4 = extractMappedIpv4(clean);
  if (mapped4) return isPrivateOrReservedIp(mapped4);

  const v4 = ipv4ToInt(clean);
  if (v4 !== null) {
    return (
      inCidr4(v4, '0.0.0.0', 8) ||        // "This" network
      inCidr4(v4, '10.0.0.0', 8) ||       // RFC1918
      inCidr4(v4, '100.64.0.0', 10) ||    // Shared CGNAT
      inCidr4(v4, '127.0.0.0', 8) ||      // Loopback
      inCidr4(v4, '169.254.0.0', 16) ||   // Link-local / Cloud Metadata
      inCidr4(v4, '172.16.0.0', 12) ||    // RFC1918
      inCidr4(v4, '192.0.0.0', 24) ||     // IETF protocol
      inCidr4(v4, '192.0.2.0', 24) ||     // TEST-NET-1
      inCidr4(v4, '192.168.0.0', 16) ||   // RFC1918
      inCidr4(v4, '198.18.0.0', 15) ||    // Benchmarking
      inCidr4(v4, '224.0.0.0', 4) ||      // Multicast
      inCidr4(v4, '240.0.0.0', 4)         // Reserved / Broadcast
    );
  }

  // IPv6 private/reserved ranges
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // Unique local (fc00::/7)
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // Link-local (fe80::/10)
    }
    if (clean.startsWith('ff')) return true; // Multicast (ff00::/8)
    return false;
  }

  // Unknown IP format → fail closed
  return true;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  options?: {
    allowLocalInDev?: boolean;
    requireHttpsInProd?: boolean;
    lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
  },
): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new AppError(400, 'INVALID_URL', 'A valid HTTP(S) URL is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'INVALID_URL', 'Malformed URL');
  }

  const isProd = process.env.NODE_ENV === 'production';
  const allowLocal = !isProd && (options?.allowLocalInDev ?? true);

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new AppError(400, 'UNSAFE_URL_SCHEME', 'Only http:// and https:// URLs are permitted');
  }

  if (
    isProd &&
    options?.requireHttpsInProd &&
    parsed.protocol !== 'https:' &&
    process.env.ALLOW_INSECURE_WEBHOOK_HTTP !== 'true'
  ) {
    throw new AppError(400, 'HTTPS_REQUIRED', 'HTTPS is required for external URLs in production');
  }

  if (parsed.username || parsed.password) {
    throw new AppError(400, 'UNSAFE_URL', 'Embedded credentials in URLs are not allowed');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.internal')) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Target host is not allowed');
  }

  const checkAddress = (addr: string) => {
    if (isMetadataIp(addr)) {
      throw new AppError(400, 'SSRF_BLOCKED', 'Cloud metadata addresses are blocked');
    }
    if (isPrivateOrReservedIp(addr)) {
      if (allowLocal && isLoopbackIp(addr)) {
        return; // Allow localhost/127.0.0.1 in non-production dev only
      }
      throw new AppError(400, 'SSRF_BLOCKED', 'Private, loopback, or reserved network addresses are not allowed');
    }
  };

  if (net.isIP(hostname)) {
    checkAddress(hostname);
    return parsed;
  }

  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    if (allowLocal) return parsed;
    throw new AppError(400, 'SSRF_BLOCKED', 'Localhost URLs are not allowed in production');
  }

  const lookup =
    options?.lookupFn ??
    ((host: string) => dns.lookup(host, { all: true, verbatim: true }));

  let records: Array<{ address: string }>;
  try {
    records = await lookup(hostname);
  } catch {
    throw new AppError(400, 'DNS_RESOLUTION_FAILED', `Could not resolve hostname "${hostname}"`);
  }

  if (!records || records.length === 0) {
    throw new AppError(400, 'DNS_RESOLUTION_FAILED', `No DNS records found for "${hostname}"`);
  }

  for (const rec of records) {
    checkAddress(rec.address);
  }

  return parsed;
}
