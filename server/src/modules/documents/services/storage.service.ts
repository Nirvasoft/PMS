import path from 'path';
import fs from 'fs/promises';
import { createReadStream } from 'fs';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../../common/logger';
import { AppError } from '../../../common/errors';
import {
  isSpacesEnabled,
  uploadToSpaces,
  downloadFromSpaces,
  deleteFromSpaces,
  existsInSpaces,
  getSpacesCdnUrl,
  getSpacesSignedUrl,
} from '../../../common/spaces';
import { signPrivateFileUrl, type SignPrivateFileOptions } from '../../../common/privateFiles';

const UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'documents');
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Storage Service — Supports both local filesystem and DigitalOcean Spaces.
 *
 * When STORAGE_PROVIDER=spaces, files are stored in DO Spaces (S3-compatible).
 * When STORAGE_PROVIDER=local (default), files are stored on local filesystem.
 */
export class StorageService {
  /**
   * Sanitizes a single path segment (e.g. companyId or entityType) to prevent traversal.
   */
  sanitizePathSegment(value: string | undefined | null, fallback = 'general'): string {
    const trimmed = String(value ?? '').trim();
    if (SAFE_SEGMENT_RE.test(trimmed)) return trimmed;
    const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
    return cleaned || fallback;
  }

  /**
   * Resolves a storageKey strictly inside UPLOAD_ROOT, throwing on any traversal attempt.
   */
  resolveLocalPath(storageKey: string): string {
    if (!storageKey || storageKey.includes('\0')) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid document storage key');
    }
    const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const segments = normalized.split('/');
    if (segments.some((seg) => seg === '..' || seg === '.')) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage path must not contain traversal segments');
    }
    const resolved = path.resolve(UPLOAD_ROOT, normalized);
    const rootWithSep = UPLOAD_ROOT.endsWith(path.sep) ? UPLOAD_ROOT : `${UPLOAD_ROOT}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage path escapes documents root');
    }
    return resolved;
  }

  /**
   * Generates the storage key with a structure that mirrors S3 conventions.
   * Pattern: {companyId}/{entityType}/{year}/{uuid}/{filename}
   */
  generateStorageKey(companyId: string, entityType: string, filename: string): string {
    const year = new Date().getFullYear();
    const uid = uuidv4();
    const safeCompany = this.sanitizePathSegment(companyId, 'company');
    const safeEntity = this.sanitizePathSegment(entityType, 'general');
    const baseName = path.basename(String(filename || 'file'));
    const safeFilename = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_') || 'file';
    return `${safeCompany}/${safeEntity}/${year}/${uid}/${safeFilename}`;
  }

  /**
   * Computes SHA-256 checksum of a file on disk using streaming (constant memory).
   */
  private computeFileSha256(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }

  /**
   * Save a file buffer to storage (Spaces or local filesystem).
   */
  async saveFile(
    storageKey: string,
    buffer: Buffer,
    contentType?: string,
    options?: { isPublic?: boolean },
  ): Promise<{ path: string; checksum: string }> {
    // Validate key containment even for Spaces to block path-injection keys
    const filePath = this.resolveLocalPath(storageKey);

    if (isSpacesEnabled()) {
      const result = await uploadToSpaces(
        `documents/${storageKey}`,
        buffer,
        contentType || 'application/octet-stream',
        options,
      );
      return { path: `documents/${storageKey}`, checksum: result.checksum };
    }

    // Local filesystem fallback
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(filePath, buffer);

    const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
    logger.info(`File saved: ${storageKey} (${buffer.length} bytes)`);
    return { path: filePath, checksum };
  }

  /**
   * Save an uploaded file directly from a temporary disk path (streaming checksum, no 500 MB RAM buffering).
   */
  async saveFromFilePath(
    storageKey: string,
    tempFilePath: string,
    contentType?: string,
    options?: { isPublic?: boolean },
  ): Promise<{ path: string; checksum: string }> {
    const targetPath = this.resolveLocalPath(storageKey);

    if (isSpacesEnabled()) {
      const buffer = await fs.readFile(tempFilePath);
      const result = await uploadToSpaces(
        `documents/${storageKey}`,
        buffer,
        contentType || 'application/octet-stream',
        options,
      );
      return { path: `documents/${storageKey}`, checksum: result.checksum };
    }

    const checksum = await this.computeFileSha256(tempFilePath);
    const dir = path.dirname(targetPath);
    await fs.mkdir(dir, { recursive: true });
    try {
      await fs.rename(tempFilePath, targetPath);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { code?: string };
      if (_errObj.code === 'EXDEV') {
        await fs.copyFile(tempFilePath, targetPath);
        await fs.unlink(tempFilePath).catch(() => {});
      } else {
        throw err;
      }
    }

    logger.info(`File saved from stream: ${storageKey}`);
    return { path: targetPath, checksum };
  }

  /**
   * Read a file from storage.
   */
  async readFile(storageKey: string): Promise<Buffer> {
    const filePath = this.resolveLocalPath(storageKey);
    if (isSpacesEnabled()) {
      return downloadFromSpaces(`documents/${storageKey}`);
    }
    return fs.readFile(filePath);
  }

  /**
   * Get the absolute path for serving/streaming a file.
   * For Spaces, returns the Spaces key (use getFileUrl for URL).
   */
  getFilePath(storageKey: string): string {
    const filePath = this.resolveLocalPath(storageKey);
    if (isSpacesEnabled()) {
      return `documents/${storageKey}`;
    }
    return filePath;
  }

  /**
   * Get a URL path for accessing the file.
   * For Spaces: returns a CDN or pre-signed URL.
   * For local: returns a relative path served by Express static.
   */
  getFileUrl(storageKey: string): string {
    if (isSpacesEnabled()) {
      return getSpacesCdnUrl(`documents/${storageKey}`);
    }
    return `/uploads/documents/${storageKey}`;
  }

  /**
   * Get a short-lived signed URL for a private vault document.
   * For Spaces: returns a pre-signed S3/Spaces URL (never public CDN).
   * For local: returns an HMAC-signed `/api/v1/private-files?ft=...` URL.
   */
  async getPrivateFileUrl(
    storageKey: string,
    options: SignPrivateFileOptions = {},
  ): Promise<string> {
    const ttlSeconds = options.ttlSeconds ?? 900;
    if (isSpacesEnabled()) {
      return getSpacesSignedUrl(`documents/${storageKey}`, ttlSeconds);
    }
    return signPrivateFileUrl('documents', storageKey, {
      ...options,
      ttlSeconds,
    });
  }

  /**
   * Get a pre-signed download URL (Spaces or local HMAC-signed URL).
   */
  async getDownloadUrl(storageKey: string, expiresIn = 3600): Promise<string> {
    return this.getPrivateFileUrl(storageKey, { inline: false, ttlSeconds: expiresIn });
  }

  /**
   * Delete a file from storage.
   */
  async deleteFile(storageKey: string): Promise<void> {
    try {
      const filePath = this.resolveLocalPath(storageKey);
      if (isSpacesEnabled()) {
        await deleteFromSpaces(`documents/${storageKey}`);
        return;
      }
      await fs.unlink(filePath);
      logger.info(`File deleted: ${storageKey}`);
    } catch (err) {
      // File might not exist — that's okay for soft-deleted records
      logger.warn(`Failed to delete file: ${storageKey}`, err);
    }
  }

  /**
   * Check if a file exists.
   */
  async fileExists(storageKey: string): Promise<boolean> {
    try {
      const filePath = this.resolveLocalPath(storageKey);
      if (isSpacesEnabled()) {
        return existsInSpaces(`documents/${storageKey}`);
      }
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

export const storageService = new StorageService();
