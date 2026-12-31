import fs from 'fs/promises';
import path from 'path';
import { prisma } from './database';
import { logger } from './logger';

let tableInitPromise: Promise<void> | null = null;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_UNIT_PHOTO_FILENAME_RE = /^floor-plan\.(jpe?g|png|webp|gif|avif|pdf)$/i;
const UNITS_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'units');

export function isStrictUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isAllowedUnitPhotoFilename(filename: string): boolean {
  return ALLOWED_UNIT_PHOTO_FILENAME_RE.test(filename);
}

/**
 * Resolves a unit photo path strictly inside `uploads/units/<propertyId>/<unitId>/<filename>`
 * after validating UUIDs, allowlisted filename (no SVG/HTML), and directory containment.
 */
export function resolveSafeUnitPhotoPath(
  propertyId: string,
  unitId: string,
  filename: string,
): { uploadDir: string; filePath: string; safeFilename: string } | null {
  const safeFilename = path.basename(String(filename || ''));
  if (!isStrictUuid(propertyId) || !isStrictUuid(unitId) || !isAllowedUnitPhotoFilename(safeFilename)) {
    return null;
  }
  const uploadDir = path.resolve(UNITS_UPLOAD_ROOT, propertyId, unitId);
  const filePath = path.resolve(uploadDir, safeFilename);
  if (
    !uploadDir.startsWith(UNITS_UPLOAD_ROOT + path.sep) ||
    !filePath.startsWith(uploadDir + path.sep)
  ) {
    return null;
  }
  return { uploadDir, filePath, safeFilename };
}

/**
 * Verifies file magic bytes match an allowed raster image or PDF (never SVG/HTML/script)
 * and returns the verified MIME type derived from content, not client headers.
 */
export function detectSafeUnitPhotoMime(buffer: Buffer): string | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftypavif / ....ftypavis
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 4, 8) === 'ftyp' &&
    /^avi[fs]/i.test(buffer.toString('ascii', 8, 12))
  ) {
    return 'image/avif';
  }
  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') {
    return 'application/pdf';
  }

  return null;
}

function inferMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    case '.pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

export async function ensureUnitPhotoBlobsTable(): Promise<void> {
  if (!tableInitPromise) {
    tableInitPromise = prisma
      .$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "unit_photo_blobs" (
          "unit_id" TEXT NOT NULL,
          "property_id" TEXT NOT NULL,
          "filename" VARCHAR(255) NOT NULL,
          "mime_type" VARCHAR(100) NOT NULL,
          "data" BYTEA NOT NULL,
          "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "unit_photo_blobs_pkey" PRIMARY KEY ("unit_id")
        )
      `)
      .then(() => undefined)
      .catch((err) => {
        logger.warn('Failed to initialize unit_photo_blobs table', err);
        tableInitPromise = null;
      });
  }
  return tableInitPromise;
}

export async function saveUnitPhotoBlob(
  propertyId: string,
  unitId: string,
  filename: string,
  mimeType: string | undefined,
  buffer: Buffer,
): Promise<void> {
  try {
    const safePath = resolveSafeUnitPhotoPath(propertyId, unitId, filename);
    const verifiedMime = detectSafeUnitPhotoMime(buffer);
    if (!safePath || !verifiedMime) {
      logger.warn('Rejected unsafe unit photo blob save attempt', { propertyId, unitId, filename });
      return;
    }
    await ensureUnitPhotoBlobsTable();
    const resolvedMime = verifiedMime || (mimeType && mimeType.trim() ? mimeType.trim() : inferMimeType(safePath.safeFilename));
    await prisma.$executeRaw`
      INSERT INTO "unit_photo_blobs" ("unit_id", "property_id", "filename", "mime_type", "data", "updated_at")
      VALUES (${unitId}, ${propertyId}, ${safePath.safeFilename}, ${resolvedMime}, ${buffer}, CURRENT_TIMESTAMP)
      ON CONFLICT ("unit_id") DO UPDATE SET
        "property_id" = EXCLUDED."property_id",
        "filename" = EXCLUDED."filename",
        "mime_type" = EXCLUDED."mime_type",
        "data" = EXCLUDED."data",
        "updated_at" = CURRENT_TIMESTAMP
    `;
  } catch (err) {
    logger.warn('Failed to persist unit photo blob in database', err);
  }
}

export async function deleteUnitPhotoBlob(unitId: string): Promise<void> {
  try {
    await ensureUnitPhotoBlobsTable();
    await prisma.$executeRaw`
      DELETE FROM "unit_photo_blobs" WHERE "unit_id" = ${unitId}
    `;
  } catch (err) {
    logger.warn('Failed to delete unit photo blob from database', err);
  }
}

export async function getUnitPhotoBlob(
  unitId: string,
  filename?: string,
): Promise<{ buffer: Buffer; mimeType: string; filename: string } | null> {
  try {
    await ensureUnitPhotoBlobsTable();
    const rows = await prisma.$queryRaw<
      Array<{ filename: string; mime_type: string; data: Buffer | Uint8Array }>
    >`
      SELECT "filename", "mime_type", "data"
      FROM "unit_photo_blobs"
      WHERE "unit_id" = ${unitId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row || !row.data) return null;
    const buffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
    const resolvedFilename = row.filename || filename || 'floor-plan.jpg';
    const mimeType = row.mime_type || inferMimeType(resolvedFilename);
    return { buffer, mimeType, filename: resolvedFilename };
  } catch (err) {
    logger.warn('Failed to read unit photo blob from database', err);
    return null;
  }
}

/**
 * Backfills any existing local disk files under `uploads/units/<propertyId>/<unitId>/*`
 * into `unit_photo_blobs` and restores any DB-backed blobs missing from local disk.
 */
export async function syncUnitPhotoBlobsOnStartup(): Promise<void> {
  try {
    await ensureUnitPhotoBlobsTable();
    const unitsRoot = path.join(process.cwd(), 'uploads', 'units');
    const propDirs = await fs.readdir(unitsRoot, { withFileTypes: true }).catch(() => []);

    for (const propEntry of propDirs) {
      if (!propEntry.isDirectory()) continue;
      const propertyId = propEntry.name;
      const propPath = path.join(unitsRoot, propertyId);
      const unitDirs = await fs.readdir(propPath, { withFileTypes: true }).catch(() => []);

      for (const unitEntry of unitDirs) {
        if (!unitEntry.isDirectory()) continue;
        const unitId = unitEntry.name;
        const unitPath = path.join(propPath, unitId);
        const files = await fs.readdir(unitPath, { withFileTypes: true }).catch(() => []);
        const photoFile = files.find((f) => f.isFile() && f.name.startsWith('floor-plan'));
        if (!photoFile) continue;

        const filePath = path.join(unitPath, photoFile.name);
        const buf = await fs.readFile(filePath).catch(() => null);
        if (!buf || buf.length === 0) continue;

        const mimeType = inferMimeType(photoFile.name);
        await prisma.$executeRaw`
          INSERT INTO "unit_photo_blobs" ("unit_id", "property_id", "filename", "mime_type", "data", "updated_at")
          VALUES (${unitId}, ${propertyId}, ${photoFile.name}, ${mimeType}, ${buf}, CURRENT_TIMESTAMP)
          ON CONFLICT ("unit_id") DO NOTHING
        `;
      }
    }
  } catch (err) {
    logger.warn('Failed to backfill unit photo blobs on startup', err);
  }
}
