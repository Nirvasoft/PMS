import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { Router, Request, Response, NextFunction } from 'express';
import { asyncHandler } from '../../middleware';
import { AppError } from '../../common/errors';
import { dataBackupService } from './backup.service';

export const backupRouter = Router();

const RESTORE_TMP_DIR = path.join(process.cwd(), 'private-storage', 'backups', '_tmp');
fs.mkdirSync(RESTORE_TMP_DIR, { recursive: true });

const ALLOWED_BACKUP_EXT = /\.(sql|sql\.gz|gz)$/i;

const backupUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, RESTORE_TMP_DIR),
    filename: (_req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `restore-${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024, files: 1 }, // 500MB max
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_BACKUP_EXT.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(AppError.validation('Only .sql.gz or .sql backup files are supported for restore.'));
    }
  },
});

/**
 * Whole-database backup & restore affects all tenants in the shared PostgreSQL instance.
 * Strictly restricted to interactive Super Admin users only (never regular Admins or API keys).
 */
export function isSuperAdminOnly(req: Request): boolean {
  const user = req.user;
  if (!user) return false;
  if (String(user.email || '').startsWith('apikey:')) return false;
  const roles = (user.roles || []).map((r) => String(r).trim().toLowerCase().replace(/\s+/g, '_'));
  if (roles.includes('api_key')) return false;
  return roles.includes('super_admin');
}

const requireSuperAdminMiddleware = (req: Request, _res: Response, next: NextFunction) => {
  if (!isSuperAdminOnly(req)) {
    next(AppError.forbidden('Only Super Admin accounts are permitted to access Data Backups and Restore.'));
    return;
  }
  next();
};

// Enforce Super Admin BEFORE any route handler or Multer file upload executes
backupRouter.use(requireSuperAdminMiddleware);

/** GET /api/v1/admin/backups — List backups, summary & auto schedule */
backupRouter.get('/', asyncHandler(async (req, res) => {
  const data = await dataBackupService.listBackups(req.user!.companyId);
  res.json({ success: true, data });
}));

/** POST /api/v1/admin/backups — Trigger 1-click manual backup */
backupRouter.post('/', asyncHandler(async (req, res) => {
  const data = await dataBackupService.createBackup(req.user!.companyId, req.user!.sub, {
    triggerType: 'manual',
    notes: req.body?.notes,
    customName: req.body?.customName,
  });
  res.status(201).json({ success: true, data });
}));

/** PUT /api/v1/admin/backups/schedule — Update auto backup schedule */
backupRouter.put('/schedule', asyncHandler(async (req, res) => {
  const data = await dataBackupService.updateSchedule(req.user!.companyId, req.body || {});
  res.json({ success: true, data });
}));

/** POST /api/v1/admin/backups/restore-upload — Upload .sql.gz or .sql file from device & restore */
backupRouter.post('/restore-upload', backupUpload.single('file'), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) {
    throw AppError.validation('Please select a .sql.gz or .sql backup file to restore.');
  }
  try {
    const data = await dataBackupService.restoreFromUploadedFile(
      req.user!.companyId,
      req.user!.sub,
      file.path,
      file.originalname,
      req.body?.confirmText,
    );
    res.json({ success: true, data });
  } finally {
    if (file.path && fs.existsSync(file.path)) {
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    }
  }
}));

/** GET /api/v1/admin/backups/:id/download — Download backup archive */
backupRouter.get('/:id/download', asyncHandler(async (req, res) => {
  const { filePath, filename } = await dataBackupService.getBackupForDownload(
    req.user!.companyId,
    req.params.id as string,
  );
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.sendFile(filePath);
}));

/** POST /api/v1/admin/backups/:id/restore — Restore database from backup */
backupRouter.post('/:id/restore', asyncHandler(async (req, res) => {
  const data = await dataBackupService.restoreBackup(
    req.user!.companyId,
    req.user!.sub,
    req.params.id as string,
    req.body?.confirmText,
  );
  res.json({ success: true, data });
}));

/** DELETE /api/v1/admin/backups/:id — Delete backup file & record */
backupRouter.delete('/:id', asyncHandler(async (req, res) => {
  const data = await dataBackupService.deleteBackup(
    req.user!.companyId,
    req.params.id as string,
  );
  res.json({ success: true, data });
}));
