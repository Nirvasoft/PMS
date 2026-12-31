import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { config } from '../../../common/config';
import { storageService } from './storage.service';
import { dashboardService } from '../../dashboard/dashboard.service';
import crypto from 'crypto';

// Allowed MIME types
export const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/gif',
  'video/mp4', 'video/quicktime',
  'application/zip', 'application/x-zip-compressed',
  'text/plain', 'text/csv',
]);

const BLOCKED_DOCUMENT_EXTENSIONS = new Set([
  'html', 'htm', 'xhtml', 'svg', 'svgz', 'xml', 'js', 'mjs', 'cjs',
  'php', 'phtml', 'jsp', 'asp', 'aspx', 'sh', 'bash', 'bat', 'cmd',
  'ps1', 'exe', 'dll', 'msi', 'scr', 'com', 'jar',
]);

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB
const SHARE_DOWNLOAD_GRANT_TTL_SEC = 15 * 60; // 15 minutes

export interface UploadedDocumentFile {
  buffer?: Buffer;
  path?: string;
  originalname: string;
  mimetype: string;
  size: number;
}

function signShareDownloadGrant(shareId: string, tokenHash: string, ttlSec = SHARE_DOWNLOAD_GRANT_TTL_SEC): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = Buffer.from(JSON.stringify({ sid: shareId, th: tokenHash.slice(0, 16), exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', `${config.jwt.secret}:share-dl`)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyShareDownloadGrant(grant: string | undefined, shareId: string, tokenHash: string): boolean {
  if (!grant || typeof grant !== 'string') return false;
  const parts = grant.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', `${config.jwt.secret}:share-dl`)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sid?: string;
      th?: string;
      exp?: number;
    };
    if (parsed.sid !== shareId) return false;
    if (parsed.th !== tokenHash.slice(0, 16)) return false;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch {
    return false;
  }
}

export class DocumentsService {
  /**
   * Shared validation for both initial uploads and new document versions.
   */
  private validateUploadedFile(file: UploadedDocumentFile): string {
    if (!ALLOWED_DOCUMENT_MIMES.has(file.mimetype)) {
      throw new AppError(400, 'INVALID_FILE_TYPE', `File type "${file.mimetype}" is not allowed`);
    }
    const extension = file.originalname.includes('.')
      ? file.originalname.split('.').pop()?.toLowerCase() || ''
      : '';
    if (extension && BLOCKED_DOCUMENT_EXTENSIONS.has(extension)) {
      throw new AppError(400, 'INVALID_FILE_TYPE', `File extension ".${extension}" is not allowed`);
    }
    if (!Number.isFinite(file.size) || file.size <= 0) {
      throw new AppError(400, 'INVALID_FILE_SIZE', 'Uploaded file is empty');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new AppError(400, 'FILE_TOO_LARGE', `File exceeds maximum size of 500 MB`);
    }
    return extension;
  }

  private async persistUploadedFile(
    storageKey: string,
    file: UploadedDocumentFile,
  ): Promise<{ path: string; checksum: string }> {
    if (file.path) {
      return storageService.saveFromFilePath(storageKey, file.path, file.mimetype);
    }
    if (file.buffer) {
      return storageService.saveFile(storageKey, file.buffer, file.mimetype);
    }
    throw new AppError(400, 'NO_FILE_CONTENT', 'Uploaded file has no readable content');
  }

  /**
   * Upload a document (server-side upload via multipart).
   * In Phase 2, this becomes a pre-signed URL flow.
   */
  async uploadDocument(
    file: UploadedDocumentFile,
    dto: {
      companyId: string;
      propertyId?: string;
      folderId?: string;
      entityType?: string;
      entityId?: string;
      name?: string;
      category?: string;
      description?: string;
      tags?: string[];
      expiryDate?: string;
      isConfidential?: boolean;
    },
    uploadedBy: string,
  ) {
    const extension = this.validateUploadedFile(file);
    const safeEntityType = dto.entityType
      ? storageService.sanitizePathSegment(dto.entityType, 'general')
      : undefined;
    const storageKey = storageService.generateStorageKey(
      dto.companyId,
      safeEntityType || 'general',
      file.originalname,
    );

    // Save to storage (streams from disk when Multer diskStorage is used)
    const { checksum } = await this.persistUploadedFile(storageKey, file);

    // Create DB record
    const doc = await prisma.document.create({
      data: {
        companyId: dto.companyId,
        propertyId: dto.propertyId,
        folderId: dto.folderId,
        entityType: safeEntityType,
        entityId: dto.entityId,
        name: dto.name || file.originalname,
        originalFilename: file.originalname,
        mimeType: file.mimetype,
        extension,
        fileSize: BigInt(file.size),
        storageKey,
        storageBucket: 'local',
        checksumSha256: checksum,
        category: dto.category,
        description: dto.description,
        tags: dto.tags || [],
        status: 'active',
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
        isConfidential: dto.isConfidential || false,
        uploadedBy,
      },
    });

    logger.info(`Document uploaded: ${doc.id} (${file.originalname})`);
    await dashboardService.invalidateWidgetCache(dto.companyId, ['documents_expiring']);
    return this.serializeDocument(doc);
  }

  /**
   * Get a single document by ID.
   */
  async getDocument(id: string, companyId: string) {
    const doc = await prisma.document.findFirst({
      where: { id, companyId, deletedAt: null },
      include: {
        folder: { select: { id: true, name: true, path: true } },
        uploader: {
          select: {
            id: true, email: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    return this.serializeDocument(doc);
  }

  /**
   * List documents with filters and pagination.
   */
  async listDocuments(companyId: string, query: {
    entityType?: string;
    entityId?: string;
    folderId?: string;
    category?: string;
    tags?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
    sort?: string;
    order?: string;
  }) {
    const page = query.page || 1;
    const limit = Math.min(query.limit || 20, 100);
    const where: Record<string, unknown> = { companyId, deletedAt: null };

    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.folderId) where.folderId = query.folderId;
    if (query.category) where.category = query.category;
    if (query.status) where.status = query.status;
    if (query.tags) {
      where.tags = { hasSome: query.tags.split(',') };
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { originalFilename: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const sortField = query.sort || 'createdAt';
    const sortOrder = query.order === 'asc' ? 'asc' : 'desc';

    const [data, total] = await Promise.all([
      prisma.document.findMany({
        where,
        include: {
          folder: { select: { id: true, name: true, path: true } },
          uploader: {
            select: {
              id: true, email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { [sortField]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.document.count({ where }),
    ]);

    return {
      data: data.map((d) => this.serializeDocument(d)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Update document metadata (not the file itself).
   */
  async updateDocument(id: string, companyId: string, data: {
    name?: string;
    description?: string;
    tags?: string[];
    category?: string;
    expiryDate?: string | null;
    folderId?: string | null;
    propertyId?: string | null;
  }) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    const updated = await prisma.document.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.tags !== undefined && { tags: data.tags }),
        ...(data.category !== undefined && { category: data.category }),
        ...(data.expiryDate !== undefined && { expiryDate: data.expiryDate ? new Date(data.expiryDate) : null }),
        ...(data.folderId !== undefined && { folderId: data.folderId }),
        ...(data.propertyId !== undefined && { propertyId: data.propertyId }),
      },
    });

    if (data.expiryDate !== undefined || data.propertyId !== undefined) {
      await dashboardService.invalidateWidgetCache(companyId, ['documents_expiring']);
    }
    return this.serializeDocument(updated);
  }

  /**
   * Soft-delete a document.
   */
  async deleteDocument(id: string, companyId: string) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    await prisma.document.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await dashboardService.invalidateWidgetCache(companyId, ['documents_expiring']);
  }

  /**
   * Upload a new version of an existing document.
   */
  async uploadNewVersion(
    id: string,
    companyId: string,
    file: UploadedDocumentFile,
    changeNotes: string | undefined,
    uploadedBy: string,
  ) {
    const extension = this.validateUploadedFile(file);

    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    // Archive current version
    await prisma.documentVersion.create({
      data: {
        documentId: doc.id,
        versionNumber: doc.currentVersion,
        storageKey: doc.storageKey,
        originalFilename: doc.originalFilename,
        fileSize: doc.fileSize,
        mimeType: doc.mimeType,
        checksumSha256: doc.checksumSha256,
        changeNotes,
        uploadedBy: doc.uploadedBy,
      },
    });

    // Save new file (streaming from disk when available)
    const newKey = storageService.generateStorageKey(companyId, doc.entityType || 'general', file.originalname);
    const { checksum } = await this.persistUploadedFile(newKey, file);

    // Update document
    const updated = await prisma.document.update({
      where: { id },
      data: {
        storageKey: newKey,
        originalFilename: file.originalname,
        mimeType: file.mimetype,
        extension,
        fileSize: BigInt(file.size),
        checksumSha256: checksum,
        currentVersion: doc.currentVersion + 1,
        uploadedBy,
      },
    });

    logger.info(`Document version ${updated.currentVersion} uploaded: ${id}`);
    return this.serializeDocument(updated);
  }

  /**
   * Get version history for a document.
   */
  async getVersions(id: string, companyId: string) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    const versions = await prisma.documentVersion.findMany({
      where: { documentId: id },
      include: {
        uploader: {
          select: {
            id: true, email: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { versionNumber: 'desc' },
    });

    // Include current version at the top
    return [
      {
        versionNumber: doc.currentVersion,
        isCurrent: true,
        originalFilename: doc.originalFilename,
        fileSize: Number(doc.fileSize),
        mimeType: doc.mimeType,
        changeNotes: null,
        createdAt: doc.updatedAt,
      },
      ...versions.map((v) => ({
        versionNumber: v.versionNumber,
        isCurrent: false,
        originalFilename: v.originalFilename,
        fileSize: Number(v.fileSize),
        mimeType: v.mimeType,
        changeNotes: v.changeNotes,
        uploadedBy: v.uploader,
        createdAt: v.createdAt,
      })),
    ];
  }

  /**
   * Get download URL / file path for a document.
   */
  async getDownloadInfo(id: string, companyId: string, userId: string) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    // Log access
    await prisma.documentAccessLog.create({
      data: { documentId: id, userId, action: 'download' },
    });

    return {
      url: await storageService.getPrivateFileUrl(doc.storageKey, {
        companyId,
        filename: doc.originalFilename,
        mimeType: doc.mimeType,
        inline: false,
      }),
      storageKey: doc.storageKey,
      filePath: storageService.getFilePath(doc.storageKey),
      filename: doc.originalFilename,
      mimeType: doc.mimeType,
    };
  }

  /**
   * Get preview URL for a document.
   */
  async getPreviewInfo(id: string, companyId: string, userId: string) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    await prisma.documentAccessLog.create({
      data: { documentId: id, userId, action: 'preview' },
    });

    return {
      url: await storageService.getPrivateFileUrl(doc.storageKey, {
        companyId,
        filename: doc.originalFilename,
        mimeType: doc.mimeType,
        inline: true,
      }),
      mimeType: doc.mimeType,
      name: doc.name,
    };
  }

  /**
   * Get expiring documents.
   */
  async getExpiringDocuments(companyId: string, days: number = 30, page = 1, limit = 20) {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    const where = {
      companyId,
      deletedAt: null,
      expiryDate: { not: null, lte: futureDate },
      status: { not: 'archived' },
    };

    const [data, total] = await Promise.all([
      prisma.document.findMany({
        where,
        include: {
          uploader: {
            select: {
              id: true, email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { expiryDate: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.document.count({ where }),
    ]);

    return {
      data: data.map((d) => {
        const daysUntilExpiry = d.expiryDate
          ? Math.ceil((d.expiryDate.getTime() - Date.now()) / 86400000)
          : null;
        return { ...this.serializeDocument(d), daysUntilExpiry };
      }),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Create a share link for a document.
   */
  async createShareLink(id: string, companyId: string, dto: {
    shareType?: string;
    expiresAt?: string;
    maxAccesses?: number;
    password?: string;
  }, userId: string) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    let passwordHash: string | null = null;
    if (dto.password) {
      const bcrypt = await import('bcryptjs');
      passwordHash = await bcrypt.hash(dto.password, 10);
    }

    const share = await prisma.documentShare.create({
      data: {
        documentId: id,
        tokenHash,
        shareType: dto.shareType || 'view',
        passwordHash,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        maxAccesses: dto.maxAccesses,
        createdBy: userId,
      },
    });

    await prisma.documentAccessLog.create({
      data: { documentId: id, userId, action: 'share' },
    });

    const baseUrl = process.env['FRONTEND_URL'] || 'http://localhost:5173';
    return {
      shareId: share.id,
      shareUrl: `${baseUrl}/shared/documents/${rawToken}`,
      expiresAt: share.expiresAt,
    };
  }

  /**
   * Get access logs for a document (paginated).
   */
  async getAccessLogs(id: string, companyId: string, page = 1, limit = 20) {
    const doc = await prisma.document.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    const where = { documentId: id };

    const [data, total] = await Promise.all([
      prisma.documentAccessLog.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.documentAccessLog.count({ where }),
    ]);

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Get download info for a specific version of a document.
   */
  async getVersionDownloadInfo(
    documentId: string,
    versionNumber: number,
    companyId: string,
    userId: string,
  ) {
    const doc = await prisma.document.findFirst({ where: { id: documentId, companyId, deletedAt: null } });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    // If current version, use the document's storageKey directly
    if (versionNumber === doc.currentVersion) {
      await prisma.documentAccessLog.create({
        data: { documentId, userId, action: 'download' },
      });
      return {
        storageKey: doc.storageKey,
        filePath: storageService.getFilePath(doc.storageKey),
        filename: doc.originalFilename,
        mimeType: doc.mimeType,
      };
    }

    // Otherwise, find the version record
    const version = await prisma.documentVersion.findUnique({
      where: { uq_doc_version: { documentId, versionNumber } },
    });
    if (!version) throw new AppError(404, 'VERSION_NOT_FOUND', `Version ${versionNumber} not found`);

    await prisma.documentAccessLog.create({
      data: { documentId, userId, action: 'download' },
    });

    return {
      storageKey: version.storageKey,
      filePath: storageService.getFilePath(version.storageKey),
      filename: version.originalFilename,
      mimeType: version.mimeType,
    };
  }

  /**
   * Resolve a public share link token and return document info.
   * Validates token, expiry, max accesses, and optionally password.
   */
  async resolveShareLink(rawToken: string, password?: string) {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const share = await prisma.documentShare.findUnique({
      where: { tokenHash },
      include: {
        document: {
          select: {
            id: true, name: true, originalFilename: true,
            mimeType: true, fileSize: true, extension: true,
            storageKey: true, description: true, category: true,
            createdAt: true, deletedAt: true,
          },
        },
      },
    });

    if (!share) throw new AppError(404, 'SHARE_NOT_FOUND', 'Share link not found or expired');
    if (share.document.deletedAt) throw new AppError(404, 'DOCUMENT_DELETED', 'Document has been deleted');

    // Check expiry
    if (share.expiresAt && share.expiresAt < new Date()) {
      throw new AppError(410, 'SHARE_EXPIRED', 'This share link has expired');
    }

    // Check max accesses
    if (share.maxAccesses && share.accessCount >= share.maxAccesses) {
      throw new AppError(410, 'SHARE_MAX_REACHED', 'This share link has reached its maximum access count');
    }

    // Check password
    if (share.passwordHash) {
      if (!password) {
        // Return a flag indicating password is required
        return {
          requiresPassword: true,
          documentName: share.document.name,
          shareType: share.shareType,
        };
      }
      const bcrypt = await import('bcryptjs');
      const valid = await bcrypt.compare(password, share.passwordHash);
      if (!valid) throw new AppError(401, 'INVALID_PASSWORD', 'Incorrect password');
    }

    // Increment access count
    await prisma.documentShare.update({
      where: { id: share.id },
      data: { accessCount: { increment: 1 } },
    });

    // Log the access
    await prisma.documentAccessLog.create({
      data: { documentId: share.documentId, action: 'view' },
    });

    const previewUrl = await storageService.getPrivateFileUrl(share.document.storageKey, {
      filename: share.document.originalFilename,
      mimeType: share.document.mimeType,
      inline: true,
    });

    const downloadUrl = share.shareType === 'download'
      ? `/api/v1/shared/documents/${encodeURIComponent(rawToken)}/download?grant=${encodeURIComponent(
          signShareDownloadGrant(share.id, share.tokenHash),
        )}`
      : undefined;

    return {
      requiresPassword: false,
      shareType: share.shareType,
      document: {
        id: share.document.id,
        name: share.document.name,
        originalFilename: share.document.originalFilename,
        mimeType: share.document.mimeType,
        fileSize: Number(share.document.fileSize),
        fileSizeFormatted: this.formatFileSize(Number(share.document.fileSize)),
        extension: share.document.extension,
        description: share.document.description,
        category: share.document.category,
        createdAt: share.document.createdAt,
        previewUrl,
        downloadUrl,
      },
    };
  }

  /**
   * Download a shared document (validates token, password/signed grant, expiry, and access limit).
   */
  async downloadSharedDocument(
    rawToken: string,
    auth?: { grant?: string; password?: string },
  ) {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const share = await prisma.documentShare.findUnique({
      where: { tokenHash },
      include: { document: true },
    });

    if (!share) throw new AppError(404, 'SHARE_NOT_FOUND', 'Share link not found');
    if (share.document.deletedAt) throw new AppError(404, 'DOCUMENT_DELETED', 'Document deleted');
    if (share.shareType !== 'download') throw new AppError(403, 'DOWNLOAD_NOT_ALLOWED', 'Download not allowed for this share link');
    if (share.expiresAt && share.expiresAt < new Date()) throw new AppError(410, 'SHARE_EXPIRED', 'Share link expired');

    const hasValidGrant = verifyShareDownloadGrant(auth?.grant, share.id, share.tokenHash);

    // Enforce password check on password-protected shares (must present a valid post-unlock grant or valid password)
    if (share.passwordHash) {
      if (!hasValidGrant) {
        if (!auth?.password) {
          throw new AppError(401, 'PASSWORD_REQUIRED', 'Password verification is required to download this shared document');
        }
        const bcrypt = await import('bcryptjs');
        const valid = await bcrypt.compare(auth.password, share.passwordHash);
        if (!valid) {
          throw new AppError(401, 'INVALID_PASSWORD', 'Incorrect password');
        }
      }
    }

    // Direct downloads (without an already-counted resolveShareLink grant) must check & increment accessCount
    if (!hasValidGrant) {
      if (share.maxAccesses && share.accessCount >= share.maxAccesses) {
        throw new AppError(410, 'SHARE_MAX_REACHED', 'Max accesses reached');
      }
      await prisma.documentShare.update({
        where: { id: share.id },
        data: { accessCount: { increment: 1 } },
      });
    }

    await prisma.documentAccessLog.create({
      data: { documentId: share.documentId, action: 'download' },
    });

    return {
      storageKey: share.document.storageKey,
      filePath: storageService.getFilePath(share.document.storageKey),
      filename: share.document.originalFilename,
      mimeType: share.document.mimeType,
    };
  }

  // ─── Helpers ──────────────────────────────────

  private serializeDocument(doc: Record<string, unknown>) {
    return {
      ...doc,
      fileSize: doc.fileSize ? Number(doc.fileSize) : 0,
      fileSizeFormatted: this.formatFileSize(Number(doc.fileSize || 0)),
    };
  }

  private formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }
}

export const documentsService = new DocumentsService();
