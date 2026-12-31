import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { config } from './config';
import { isSpacesEnabled, downloadFromSpaces } from './spaces';

export type PrivateFileBucket = 'documents' | 'portal' | 'maintenance' | 'leases' | 'workflow';

const BUCKET_ROOTS: Record<PrivateFileBucket, string> = {
  documents: path.resolve(process.cwd(), 'uploads', 'documents'),
  portal: path.resolve(process.cwd(), 'storage', 'portal'),
  maintenance: path.resolve(process.cwd(), 'storage', 'maintenance'),
  leases: path.resolve(process.cwd(), 'uploads', 'leases'),
  workflow: path.resolve(process.cwd(), 'uploads', 'workflow-attachments'),
};

const ACTIVE_DANGEROUS_EXT = /\.(html?|xhtml|svgz?|xml|mhtml|shtml|js|mjs|cjs|hta|php|phtml|jsp|asp|aspx)$/i;
const ACTIVE_DANGEROUS_MIME = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript|text\/xml|application\/xml)$/i;

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

interface SignedFilePayload {
  /** Bucket identifier */
  b: PrivateFileBucket;
  /** Relative storage key inside the bucket */
  k: string;
  /** Optional tenant company ID for audit/scoping */
  c?: string;
  /** Suggested download filename */
  fn?: string;
  /** Explicit MIME type */
  mt?: string;
  /** Render inline when safe (PDF, raster images, video) */
  inl?: boolean;
  /** Expiry unix timestamp in seconds */
  exp: number;
}

function getSigningKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${config.jwt.secret}:pms-private-files-v1`)
    .digest();
}

function signPayload(payload: SignedFilePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPrivateFileToken(token: string): SignedFilePayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf('.')) return null;

  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedFilePayload;
    if (
      !parsed ||
      typeof parsed.b !== 'string' ||
      !(parsed.b in BUCKET_ROOTS) ||
      typeof parsed.k !== 'string' ||
      !parsed.k ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface SignPrivateFileOptions {
  companyId?: string;
  filename?: string;
  mimeType?: string;
  inline?: boolean;
  ttlSeconds?: number;
}

/**
 * Generates a short-lived HMAC-signed URL served by `GET /api/v1/private-files`.
 */
export function signPrivateFileUrl(
  bucket: PrivateFileBucket,
  relativeKey: string,
  options: SignPrivateFileOptions = {},
): string {
  const normalizedKey = relativeKey.replace(/\\/g, '/').replace(/^\/+/, '');
  const ttl = Math.max(60, Math.min(options.ttlSeconds ?? 3600, 86400));
  const token = signPayload({
    b: bucket,
    k: normalizedKey,
    c: options.companyId,
    fn: options.filename,
    mt: options.mimeType,
    inl: options.inline ?? true,
    exp: Math.floor(Date.now() / 1000) + ttl,
  });
  return `/api/v1/private-files?ft=${encodeURIComponent(token)}`;
}

/**
 * Converts a stored internal private path (e.g. `/storage/portal/...`, `/uploads/leases/...`)
 * into a short-lived HMAC-signed `/api/v1/private-files?ft=...` URL.
 * External `https://` URLs or already-signed URLs are returned unchanged.
 */
export function toSignedPrivateFileUrl(
  storedUrl: string | null | undefined,
  companyId?: string,
  ttlSeconds = 3600,
): string | null {
  if (!storedUrl || typeof storedUrl !== 'string') return storedUrl ?? null;
  const trimmed = storedUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/api/v1/private-files?')) {
    return trimmed;
  }

  const cleanPath = trimmed.split('?')[0];
  const mappings: Array<{ prefixes: string[]; bucket: PrivateFileBucket }> = [
    { prefixes: ['/api/v1/storage/portal/', '/storage/portal/'], bucket: 'portal' },
    { prefixes: ['/api/v1/storage/maintenance/', '/storage/maintenance/'], bucket: 'maintenance' },
    { prefixes: ['/api/v1/uploads/leases/', '/uploads/leases/'], bucket: 'leases' },
    { prefixes: ['/api/v1/uploads/workflow-attachments/', '/uploads/workflow-attachments/'], bucket: 'workflow' },
  ];

  for (const { prefixes, bucket } of mappings) {
    for (const prefix of prefixes) {
      if (cleanPath.startsWith(prefix)) {
        const key = cleanPath.slice(prefix.length);
        if (!key) return trimmed;
        return signPrivateFileUrl(bucket, key, {
          companyId,
          filename: path.basename(key),
          inline: true,
          ttlSeconds,
        });
      }
    }
  }

  return trimmed;
}

/**
 * Signs `url` properties on an array of photo records (e.g. TicketPhoto).
 */
export function signPhotoUrls<T extends { url?: string | null }>(
  photos: T[] | undefined | null,
  companyId?: string,
): T[] {
  if (!Array.isArray(photos)) return [];
  return photos.map((photo) => ({
    ...photo,
    url: toSignedPrivateFileUrl(photo.url, companyId) ?? photo.url,
  }));
}

function resolveSafeFilePath(bucket: PrivateFileBucket, relativeKey: string): string | null {
  const root = BUCKET_ROOTS[bucket];
  if (!root || !relativeKey) return null;
  const cleaned = relativeKey.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && resolved.startsWith(root + path.sep)) {
    return resolved;
  }
  return null;
}

function sanitizeHeaderFilename(name: string): string {
  return path.basename(name).replace(/["\\\r\n]/g, '_').slice(0, 200) || 'file';
}

export const privateFilesRouter = Router();

/**
 * GET /api/v1/private-files?ft=<hmac_signed_token>
 * Streams private files (vault documents, portal payment slips, maintenance photos,
 * lease PDFs, workflow attachments) strictly after verifying the HMAC signature,
 * expiry timestamp, and directory containment boundary.
 */
privateFilesRouter.get('/', async (req: Request, res: Response) => {
  const token = typeof req.query.ft === 'string' ? req.query.ft : '';
  const payload = verifyPrivateFileToken(token);
  if (!payload) {
    res.status(401).json({
      success: false,
      errors: [{ code: 'INVALID_FILE_TOKEN', message: 'Invalid or expired file access token' }],
    });
    return;
  }

  const filename = sanitizeHeaderFilename(payload.fn || path.basename(payload.k));
  const ext = path.extname(filename).toLowerCase();
  const detectedMime = payload.mt || MIME_BY_EXT[ext] || 'application/octet-stream';
  const isDangerousActive = ACTIVE_DANGEROUS_EXT.test(filename) || ACTIVE_DANGEROUS_MIME.test(detectedMime);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Content-Type', isDangerousActive ? 'application/octet-stream' : detectedMime);

  if (isDangerousActive) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  } else {
    const disposition = payload.inl ? 'inline' : 'attachment';
    res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
  }

  // Document Vault in DigitalOcean Spaces mode
  if (payload.b === 'documents' && isSpacesEnabled()) {
    try {
      const buffer = await downloadFromSpaces(`documents/${payload.k}`);
      res.setHeader('Content-Length', buffer.length);
      res.send(buffer);
      return;
    } catch {
      res.status(404).end();
      return;
    }
  }

  const filePath = resolveSafeFilePath(payload.b, payload.k);
  if (!filePath) {
    res.status(400).end();
    return;
  }

  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Length', stat.size);
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).end();
    });
    stream.pipe(res);
  } catch {
    res.status(404).end();
  }
});
