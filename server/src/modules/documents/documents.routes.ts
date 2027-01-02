import { Router, Request, Response } from 'express';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { asyncHandler } from '../../middleware';
import { authSensitiveRateLimiter } from '../../middleware/authRateLimit';
import { AppError } from '../../common/errors';
import { documentsService, ALLOWED_DOCUMENT_MIMES } from './services/documents.service';
import { foldersService } from './services/folders.service';
import { storageService } from './services/storage.service';
import { isSpacesEnabled } from '../../common/spaces';

const DOC_UPLOAD_TMP_DIR = path.resolve(process.cwd(), 'private-storage', 'tmp', 'documents');
fs.mkdirSync(DOC_UPLOAD_TMP_DIR, { recursive: true });

async function cleanupTempUpload(filePath?: string): Promise<void> {
  if (!filePath) return;
  await fsPromises.unlink(filePath).catch(() => {});
}

async function sendDocumentDownload(
  res: Response,
  info: { storageKey: string; filePath: string; filename: string; mimeType?: string | null },
) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  if (isSpacesEnabled()) {
    const buffer = await storageService.readFile(info.storageKey);
    const safeFilename = info.filename.replace(/["\\\r\n]/g, '_');
    res.setHeader('Content-Type', info.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
    return;
  }
  res.download(info.filePath, info.filename);
}

// Multer setup — stream uploads to private temp disk (prevents 500 MB RAM OOM spikes)
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(DOC_UPLOAD_TMP_DIR, { recursive: true }, (err) => cb(err, DOC_UPLOAD_TMP_DIR));
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 }, // 500 MB
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOCUMENT_MIMES.has(file.mimetype)) {
      cb(new AppError(400, 'INVALID_FILE_TYPE', `File type "${file.mimetype}" is not allowed`) as any);
      return;
    }
    cb(null, true);
  },
});

// ═══════════════════════════════════════════════════
// DOCUMENTS ROUTES
// ═══════════════════════════════════════════════════

export const documentsRouter = Router();

/** POST /documents — Upload a document */
documentsRouter.post('/', upload.single('file'), asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ success: false, errors: [{ message: 'No file provided' }] });
    return;
  }

  try {
    const result = await documentsService.uploadDocument(
      req.file,
      {
        companyId: req.user!.companyId,
        propertyId: req.body.propertyId,
        folderId: req.body.folderId,
        entityType: req.body.entityType,
        entityId: req.body.entityId,
        name: req.body.name,
        category: req.body.category,
        description: req.body.description,
        tags: req.body.tags ? JSON.parse(req.body.tags) : undefined,
        expiryDate: req.body.expiryDate,
        isConfidential: req.body.isConfidential === 'true',
      },
      req.user!.sub,
    );

    res.status(201).json({ success: true, data: result });
  } finally {
    await cleanupTempUpload(req.file.path);
  }
}));

/** GET /documents — List documents with filters */
documentsRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const result = await documentsService.listDocuments(req.user!.companyId, {
    entityType: req.query.entityType as string,
    entityId: req.query.entityId as string,
    folderId: req.query.folderId as string,
    category: req.query.category as string,
    tags: req.query.tags as string,
    status: req.query.status as string,
    search: req.query.search as string,
    page: Math.max(1, parseInt(req.query.page as string, 10) || 1),
    limit: Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100),
    sort: req.query.sort as string,
    order: req.query.order as string,
  });

  res.json({ success: true, ...result });
}));

/** GET /documents/expiring — Get expiring documents */
documentsRouter.get('/expiring', asyncHandler(async (req: Request, res: Response) => {
  const result = await documentsService.getExpiringDocuments(
    req.user!.companyId,
    parseInt(req.query.days as string, 10) || 30,
    Math.max(1, parseInt(req.query.page as string, 10) || 1),
    Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100),
  );
  res.json({ success: true, ...result });
}));

/** GET /documents/:id — Get document detail */
documentsRouter.get('/:id', asyncHandler(async (req: Request, res: Response) => {
  const doc = await documentsService.getDocument(req.params.id as string, req.user!.companyId);
  res.json({ success: true, data: doc });
}));

/** PUT /documents/:id — Update document metadata */
documentsRouter.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const doc = await documentsService.updateDocument(req.params.id as string, req.user!.companyId, req.body);
  res.json({ success: true, data: doc });
}));

/** DELETE /documents/:id — Soft delete */
documentsRouter.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  await documentsService.deleteDocument(req.params.id as string, req.user!.companyId);
  res.status(204).send();
}));

/** POST /documents/:id/versions — Upload new version */
documentsRouter.post('/:id/versions', upload.single('file'), asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ success: false, errors: [{ message: 'No file provided' }] });
    return;
  }

  try {
    const doc = await documentsService.uploadNewVersion(
      req.params.id as string,
      req.user!.companyId,
      req.file,
      req.body.changeNotes,
      req.user!.sub,
    );

    res.json({ success: true, data: doc });
  } finally {
    await cleanupTempUpload(req.file.path);
  }
}));

/** GET /documents/:id/versions — Get version history */
documentsRouter.get('/:id/versions', asyncHandler(async (req: Request, res: Response) => {
  const versions = await documentsService.getVersions(req.params.id as string, req.user!.companyId);
  res.json({ success: true, data: versions });
}));

/** GET /documents/:id/download — Get download URL / stream file */
documentsRouter.get('/:id/download', asyncHandler(async (req: Request, res: Response) => {
  const info = await documentsService.getDownloadInfo(
    req.params.id as string, req.user!.companyId, req.user!.sub,
  );

  // Stream the file directly (supports both local disk and DigitalOcean Spaces)
  await sendDocumentDownload(res, info);
}));

/** GET /documents/:id/preview — Get preview info */
documentsRouter.get('/:id/preview', asyncHandler(async (req: Request, res: Response) => {
  const info = await documentsService.getPreviewInfo(
    req.params.id as string, req.user!.companyId, req.user!.sub,
  );
  res.json({ success: true, data: info });
}));

/** POST /documents/:id/share — Create share link */
documentsRouter.post('/:id/share', asyncHandler(async (req: Request, res: Response) => {
  const result = await documentsService.createShareLink(
    req.params.id as string,
    req.user!.companyId,
    req.body,
    req.user!.sub,
  );
  res.json({ success: true, data: result });
}));

/** GET /documents/:id/access-logs — Get access logs for a document */
documentsRouter.get('/:id/access-logs', asyncHandler(async (req: Request, res: Response) => {
  const result = await documentsService.getAccessLogs(
    req.params.id as string,
    req.user!.companyId,
    Math.max(1, parseInt(req.query.page as string, 10) || 1),
    Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100),
  );
  res.json({ success: true, ...result });
}));

/** GET /documents/:id/versions/:versionNumber/download — Download specific version */
documentsRouter.get('/:id/versions/:versionNumber/download', asyncHandler(async (req: Request, res: Response) => {
  const info = await documentsService.getVersionDownloadInfo(
    req.params.id as string,
    parseInt(req.params.versionNumber as string),
    req.user!.companyId,
    req.user!.sub,
  );
  await sendDocumentDownload(res, info);
}));

// ═══════════════════════════════════════════════════
// DOCUMENT FOLDERS ROUTES
// ═══════════════════════════════════════════════════

export const documentFoldersRouter = Router();

/** GET /document-folders — List/tree folders */
documentFoldersRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const result = await foldersService.listFolders(req.user!.companyId, {
    parentId: req.query.parentId as string,
    propertyId: req.query.propertyId as string,
    entityType: req.query.entityType as string,
    entityId: req.query.entityId as string,
    tree: req.query.tree === 'true',
  });
  res.json({ success: true, data: result });
}));

/** POST /document-folders — Create folder */
documentFoldersRouter.post('/', asyncHandler(async (req: Request, res: Response) => {
  const folder = await foldersService.createFolder(req.user!.companyId, req.body, req.user!.sub);
  res.status(201).json({ success: true, data: folder });
}));

/** PUT /document-folders/:id — Update folder */
documentFoldersRouter.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const folder = await foldersService.updateFolder(req.params.id as string, req.user!.companyId, req.body);
  res.json({ success: true, data: folder });
}));

/** DELETE /document-folders/:id — Delete folder */
documentFoldersRouter.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  await foldersService.deleteFolder(req.params.id as string, req.user!.companyId);
  res.status(204).send();
}));

// ═══════════════════════════════════════════════════
// PUBLIC SHARED DOCUMENT ROUTES (no auth required)
// ═══════════════════════════════════════════════════

export const sharedDocumentsRouter = Router();

/** POST /shared/documents/:token — Resolve a share link (with optional password) */
sharedDocumentsRouter.post('/:token', authSensitiveRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const result = await documentsService.resolveShareLink(
    req.params.token as string,
    req.body.password,
  );
  res.json({ success: true, data: result });
}));

/** GET /shared/documents/:token/download — Download shared document */
sharedDocumentsRouter.get('/:token/download', authSensitiveRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const grant = typeof req.query.grant === 'string'
    ? req.query.grant
    : typeof req.headers['x-share-grant'] === 'string'
      ? req.headers['x-share-grant']
      : undefined;
  const password = typeof req.headers['x-share-password'] === 'string'
    ? req.headers['x-share-password']
    : undefined;

  const info = await documentsService.downloadSharedDocument(req.params.token as string, {
    grant,
    password,
  });
  await sendDocumentDownload(res, info);
}));
