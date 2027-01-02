import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { validateRequest } from '../../middleware/validateRequest';
import { visitorsService } from './visitors.service';
import {
  preRegisterVisitorSchema, scanQrSchema,
  walkinRequestSchema, walkinRespondSchema,
} from './visitors.schema';
import { requireModuleAccess, isSuperAdminRequest } from '../auth/guards/roleGuard';

const securityVisitorGuard = requireModuleAccess({
  read: ['security-dashboard.read', 'security-access-events.read', 'security-incidents.read'],
  write: ['security-dashboard.write', 'security-access-events.write', 'security-incidents.write'],
  apiReadScopes: ['visitors:read'],
  apiWriteScopes: ['visitors:write'],
});

const p = (req: Request, key: string) => req.params[key] as string;

// ═══════════════════════════════════════════════
// PUBLIC VISITOR PASS ROUTER — /api/v1/visitors (mounted before authMiddleware)
// ═══════════════════════════════════════════════
export const publicVisitorsRouter = Router();

/** GET /visitors/pass/:token — Public QR pass page (accessible without login) */
publicVisitorsRouter.get('/pass/:token', asyncHandler(async (req, res) => {
  const data = await visitorsService.getPassByToken(p(req, 'token'));
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════════════
// VISITORS ROUTER — /api/v1/visitors
// ═══════════════════════════════════════════════
export const visitorsRouter = Router();

/** POST /visitors/pre-register */
visitorsRouter.post('/pre-register', validateRequest(preRegisterVisitorSchema), asyncHandler(async (req, res) => {
  const data = await visitorsService.preRegister(req.user!.companyId, req.user!.sub, req.body);
  res.status(201).json({ success: true, data });
}));

/** POST /visitors/scan — Security gate scan */
visitorsRouter.post('/scan', securityVisitorGuard, validateRequest(scanQrSchema), asyncHandler(async (req, res) => {
  const data = await visitorsService.scanQrCode(req.user!.companyId, req.user!.sub, req.body);
  res.json({ success: true, data });
}));

/** POST /visitors/walkin — Walk-in request (security gate) */
visitorsRouter.post('/walkin', securityVisitorGuard, validateRequest(walkinRequestSchema), asyncHandler(async (req, res) => {
  const data = await visitorsService.requestWalkIn(req.user!.companyId, req.user!.sub, req.body);
  res.status(202).json({ success: true, data });
}));

/** POST /visitors/walkin/respond — Host (or authorized security staff) responds */
visitorsRouter.post('/walkin/respond', validateRequest(walkinRespondSchema), asyncHandler(async (req, res) => {
  const perms = req.user!.permissions ?? [];
  const isSecurityStaff =
    isSuperAdminRequest(req) ||
    ['security-dashboard.write', 'security-access-events.write', 'security-incidents.write'].some((code) => perms.includes(code));
  const data = await visitorsService.respondToWalkIn(req.user!.companyId, req.user!.sub, req.body, isSecurityStaff);
  res.json({ success: true, data });
}));

/** POST /visitors/:id/cancel — Cancel a pass */
visitorsRouter.post('/:id/cancel', asyncHandler(async (req, res) => {
  const data = await visitorsService.cancelVisitor(req.user!.companyId, req.user!.sub, p(req, 'id'));
  res.json({ success: true, data });
}));

/** GET /visitors/active — Security: active visitors */
visitorsRouter.get('/active', securityVisitorGuard, asyncHandler(async (req, res) => {
  const data = await visitorsService.getActiveVisitors(
    req.user!.companyId, req.query.propertyId as string,
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════════════
// PORTAL VISITORS — registered on portalRouter
// ═══════════════════════════════════════════════
export const portalVisitorsRouter = Router();

/** GET /portal/visitors */
portalVisitorsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await visitorsService.getPortalVisitors(req.user!.companyId, req.user!.sub, {
    status: req.query.status as string,
    page: parseInt(req.query.page as string) || 1,
    limit: Math.min(parseInt(req.query.limit as string) || 20, 50),
  });
  res.json({ success: true, ...data });
}));

// ═══════════════════════════════════════════════
// BLACKLIST ADMIN — /api/v1/visitors/blacklist
// ═══════════════════════════════════════════════
export const blacklistRouter = Router();

/** GET /visitors/blacklist */
blacklistRouter.get('/', asyncHandler(async (req, res) => {
  const data = await visitorsService.getBlacklist(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
    search: req.query.search as string,
    isActive: req.query.isActive as string,
    page: parseInt(req.query.page as string) || 1,
    limit: Math.min(parseInt(req.query.limit as string) || 20, 50),
  });
  res.json({ success: true, ...data });
}));

/** POST /visitors/blacklist */
blacklistRouter.post('/', asyncHandler(async (req, res) => {
  const data = await visitorsService.createBlacklistEntry(req.user!.companyId, req.user!.sub, req.body);
  res.status(201).json({ success: true, data });
}));

/** PUT /visitors/blacklist/:id */
blacklistRouter.put('/:id', asyncHandler(async (req, res) => {
  const data = await visitorsService.updateBlacklistEntry(req.user!.companyId, p(req, 'id'), req.body);
  res.json({ success: true, data });
}));

/** DELETE /visitors/blacklist/:id */
blacklistRouter.delete('/:id', asyncHandler(async (req, res) => {
  await visitorsService.deleteBlacklistEntry(req.user!.companyId, p(req, 'id'));
  res.json({ success: true });
}));
