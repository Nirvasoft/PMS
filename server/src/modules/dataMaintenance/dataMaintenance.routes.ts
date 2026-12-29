import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { AppError } from '../../common/errors';
import { dataMaintenanceService, type PurgeScope } from './dataMaintenance.service';

export const dataMaintenanceRouter = Router();

const requireSuperAdmin = (req: Request) => {
  const roles = req.user?.roles || [];
  const isSuperAdmin = roles.some(
    (r) => String(r).toLowerCase().replace(/\s+/g, '_') === 'super_admin',
  );
  if (!isSuperAdmin) {
    throw AppError.forbidden('Only Super Admin can access Data Maintenance & Transaction Purge.');
  }
};

/** GET /api/v1/admin/data-maintenance/preview?scope=property&propertyId=... */
dataMaintenanceRouter.get('/preview', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const scopeRaw = String(req.query.scope || 'property').trim().toLowerCase();
  const scope: PurgeScope = scopeRaw === 'all' ? 'all' : 'property';
  const propertyId = typeof req.query.propertyId === 'string' ? req.query.propertyId : undefined;
  const data = await dataMaintenanceService.getPreview(req.user!.companyId, scope, propertyId);
  res.json({ success: true, data });
}));

/** POST /api/v1/admin/data-maintenance/purge-transactions */
dataMaintenanceRouter.post('/purge-transactions', asyncHandler(async (req, res) => {
  requireSuperAdmin(req);
  const scopeRaw = String(req.body?.scope || '').trim().toLowerCase();
  const scope: PurgeScope = scopeRaw === 'all' ? 'all' : 'property';
  const skipBackup = req.body?.autoBackup === false || req.body?.skipBackup === true;
  const data = await dataMaintenanceService.purgeTransactions(req.user!.companyId, req.user!.sub, {
    scope,
    propertyId: typeof req.body?.propertyId === 'string' ? req.body.propertyId : undefined,
    confirmText: String(req.body?.confirmText || ''),
    skipBackup,
  });
  res.json({ success: true, data });
}));
