import { Router, Request } from 'express';
import QRCode from 'qrcode';
import { asyncHandler } from '../../middleware';
import { validateRequest } from '../../middleware/validateRequest';
import { mallService } from './mall.service';
import { shopProfileRequestsService } from './shopProfileRequests.service';
import { cachedPublic } from './publicCache';
import { createRateLimiter } from './publicRateLimit';
import { requirePermission } from '../auth/guards/roleGuard';
import {
  upsertMallPropertySchema, upsertShopProfileSchema, saveFloorPlanSchema, publicEnquirySchema,
  upsertCommercialLeaseSchema,
  submitGtoSchema, verifyGtoSchema,
  createCamPoolSchema, updateCamPoolSchema, generateCamBillingSchema, runReconciliationSchema,
  createEventSchema, updateEventSchema, createBoothSchema,
  createSensorSchema,
} from './mall.schema';

const router = Router();
const publicRouter = Router();

// Helper
const getCompanyId = (req: Request): string => req.user!.companyId;
const getUserId = (req: Request): string => req.user!.sub;

// ═══════════════════════════════════════
//  MALL PROPERTY CONFIG
// ═══════════════════════════════════════

router.get('/properties/:propertyId/config', asyncHandler(async (req, res) => {
  const data = await mallService.getMallProperty(String(req.params.propertyId), getCompanyId(req));
  res.json({ success: true, data });
}));

router.put('/properties/:propertyId/config', validateRequest(upsertMallPropertySchema), asyncHandler(async (req, res) => {
  const data = await mallService.upsertMallProperty(String(req.params.propertyId), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  SHOP MAP (floor plan grid)
// ═══════════════════════════════════════

router.get('/properties/:propertyId/floor-plan', asyncHandler(async (req, res) => {
  const data = await mallService.getFloorPlan(
    getCompanyId(req), String(req.params.propertyId), String(req.query.floor ?? ''),
  );
  res.json({ success: true, data });
}));

router.put('/properties/:propertyId/floor-plan', requirePermission('mall-shops.write'), validateRequest(saveFloorPlanSchema), asyncHandler(async (req, res) => {
  const data = await mallService.saveFloorPlan(
    getCompanyId(req), String(req.params.propertyId), String(req.query.floor ?? ''), req.body,
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  SHOP PROFILES
// ═══════════════════════════════════════
// Static path must come before parameterized /shops/:unitId
router.get('/shops/available-units', asyncHandler(async (req, res) => {
  const data = await mallService.listAvailableUnits(getCompanyId(req), req.query.propertyId as string);
  res.json({ success: true, data });
}));

router.get('/shops', asyncHandler(async (req, res) => {
  const result = await mallService.listShops(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    tradeCategory: req.query.tradeCategory as string,
    shopZone: req.query.shopZone as string,
    isAnchor: req.query.isAnchor === 'true' ? true : req.query.isAnchor === 'false' ? false : undefined,
    page: Math.max(1, Number(req.query.page) || 1),
    limit: Math.min(Math.max(Number(req.query.limit) || 50, 1), 200),
  });
  res.json({ success: true, ...result });
}));

router.get('/shops/:unitId', asyncHandler(async (req, res) => {
  const data = await mallService.getShopProfile(String(req.params.unitId), getCompanyId(req));
  res.json({ success: true, data });
}));

router.put('/shops/:unitId/profile', validateRequest(upsertShopProfileSchema), asyncHandler(async (req, res) => {
  const data = await mallService.upsertShopProfile(String(req.params.unitId), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.delete('/shops/:unitId/profile', requirePermission('mall-shops.write'), asyncHandler(async (req, res) => {
  const data = await mallService.deleteShopProfile(String(req.params.unitId), getCompanyId(req));
  res.json({ success: true, data });
}));

router.get('/tenant-mix', asyncHandler(async (req, res) => {
  const data = await mallService.getTenantMix(req.query.propertyId as string, getCompanyId(req));
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  TENANT SELF-SERVICE SHOP PROFILE REQUESTS
// ═══════════════════════════════════════

router.get('/shop-requests', asyncHandler(async (req, res) => {
  const result = await shopProfileRequestsService.listForAdmin(getCompanyId(req), {
    propertyId: req.query.propertyId as string | undefined,
    status: req.query.status as string | undefined,
  });
  res.json({ success: true, ...result });
}));

router.post('/shop-requests/:id/approve', requirePermission('mall-shops.write'), asyncHandler(async (req, res) => {
  const data = await shopProfileRequestsService.approveRequest(
    getCompanyId(req),
    getUserId(req),
    String(req.params.id),
    req.body?.reviewNote,
  );
  res.json({ success: true, data });
}));

router.post('/shop-requests/:id/reject', requirePermission('mall-shops.write'), asyncHandler(async (req, res) => {
  const data = await shopProfileRequestsService.rejectRequest(
    getCompanyId(req),
    getUserId(req),
    String(req.params.id),
    req.body?.reviewNote,
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  COMMERCIAL LEASES
// ═══════════════════════════════════════

router.get('/commercial-leases/:leaseId', asyncHandler(async (req, res) => {
  const data = await mallService.getCommercialLease(String(req.params.leaseId), getCompanyId(req));
  res.json({ success: true, data });
}));

router.put('/commercial-leases/:leaseId', validateRequest(upsertCommercialLeaseSchema), asyncHandler(async (req, res) => {
  const data = await mallService.upsertCommercialLease(String(req.params.leaseId), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  GTO SUBMISSIONS
// ═══════════════════════════════════════

router.get('/gto', asyncHandler(async (req, res) => {
  const result = await mallService.listGtoSubmissions(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    leaseId: req.query.leaseId as string,
    month: req.query.month ? Number(req.query.month) : undefined,
    year: req.query.year ? Number(req.query.year) : undefined,
    verified: req.query.verified === 'true' ? true : req.query.verified === 'false' ? false : undefined,
    page: Math.max(1, Number(req.query.page) || 1),
    limit: Math.min(Math.max(Number(req.query.limit) || 50, 1), 200),
  });
  res.json({ success: true, ...result });
}));

router.post('/gto', validateRequest(submitGtoSchema), asyncHandler(async (req, res) => {
  const data = await mallService.submitGto(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.post('/gto/:id/verify', validateRequest(verifyGtoSchema), asyncHandler(async (req, res) => {
  const data = await mallService.verifyGto(String(req.params.id), getCompanyId(req), getUserId(req), req.body);
  res.json({ success: true, data });
}));

router.get('/gto/summary', asyncHandler(async (req, res) => {
  const data = await mallService.getGtoSummary(
    req.query.propertyId as string, getCompanyId(req),
    Number(req.query.month), Number(req.query.year),
  );
  res.json({ success: true, data });
}));

router.get('/gto/pending-alerts', asyncHandler(async (req, res) => {
  const data = await mallService.getPendingGtoAlerts(
    req.query.propertyId as string, getCompanyId(req),
    Number(req.query.month), Number(req.query.year),
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  CAM MANAGEMENT
// ═══════════════════════════════════════

router.get('/cam/pools', asyncHandler(async (req, res) => {
  const data = await mallService.listCamPools(
    getCompanyId(req), req.query.propertyId as string, Number(req.query.year),
  );
  res.json({ success: true, data });
}));

router.post('/cam/pools', validateRequest(createCamPoolSchema), asyncHandler(async (req, res) => {
  const data = await mallService.createCamPool(getCompanyId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.put('/cam/pools/:id', validateRequest(updateCamPoolSchema), asyncHandler(async (req, res) => {
  const data = await mallService.updateCamPool(String(req.params.id), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.get('/cam/billing', asyncHandler(async (req, res) => {
  const data = await mallService.listCamBillings(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    month: req.query.month ? Number(req.query.month) : undefined,
    year: req.query.year ? Number(req.query.year) : undefined,
    unitId: req.query.unitId as string,
  });
  res.json({ success: true, data });
}));

router.get('/cam/reconciliations', asyncHandler(async (req, res) => {
  const data = await mallService.listCamReconciliations(
    getCompanyId(req), req.query.propertyId as string, Number(req.query.year),
  );
  res.json({ success: true, data });
}));

router.post('/cam/billing/generate', validateRequest(generateCamBillingSchema), asyncHandler(async (req, res) => {
  const data = await mallService.generateCamBillings(
    getCompanyId(req), req.body.propertyId, req.body.month, req.body.year,
  );
  res.status(201).json({ success: true, data });
}));

router.post('/cam/reconciliation/run', validateRequest(runReconciliationSchema), asyncHandler(async (req, res) => {
  const data = await mallService.runCamReconciliation(
    getCompanyId(req), req.body.propertyId, req.body.year,
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  EVENTS & BOOTHS
// ═══════════════════════════════════════

router.get('/events', asyncHandler(async (req, res) => {
  const result = await mallService.listEvents(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    status: req.query.status as string,
    from: req.query.from as string,
    to: req.query.to as string,
    page: Math.max(1, Number(req.query.page) || 1),
    limit: Math.min(Math.max(Number(req.query.limit) || 20, 1), 200),
  });
  res.json({ success: true, ...result });
}));

router.post('/events', validateRequest(createEventSchema), asyncHandler(async (req, res) => {
  const data = await mallService.createEvent(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.put('/events/:id', validateRequest(updateEventSchema), asyncHandler(async (req, res) => {
  const data = await mallService.updateEvent(String(req.params.id), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.get('/events/:id', asyncHandler(async (req, res) => {
  const data = await mallService.getEventDetail(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/events/:eventId/booths', validateRequest(createBoothSchema), asyncHandler(async (req, res) => {
  const data = await mallService.createBooth(String(req.params.eventId), getCompanyId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.put('/booths/:id', asyncHandler(async (req, res) => {
  const data = await mallService.updateBooth(String(req.params.id), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.post('/booths/:id/invoice', asyncHandler(async (req, res) => {
  const data = await mallService.invoiceBooth(String(req.params.id), getCompanyId(req), getUserId(req));
  res.status(201).json({ success: true, data });
}));

// ═══════════════════════════════════════
//  FOOTFALL SENSORS
// ═══════════════════════════════════════

router.get('/footfall/sensors', asyncHandler(async (req, res) => {
  const data = await mallService.listSensors(getCompanyId(req), req.query.propertyId as string);
  res.json({ success: true, data });
}));

router.post('/footfall/sensors', validateRequest(createSensorSchema), asyncHandler(async (req, res) => {
  const data = await mallService.createSensor(getCompanyId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.put('/footfall/sensors/:id', asyncHandler(async (req, res) => {
  const data = await mallService.updateSensor(String(req.params.id), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.delete('/footfall/sensors/:id', asyncHandler(async (req, res) => {
  const data = await mallService.deleteSensor(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

router.patch('/footfall/sensors/:id/toggle', asyncHandler(async (req, res) => {
  const data = await mallService.toggleSensorActive(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/footfall/sensors/:id/sync', asyncHandler(async (req, res) => {
  const data = await mallService.syncFootfallSensor(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/footfall/sync-all', asyncHandler(async (req, res) => {
  const data = await mallService.syncAllFootfallSensors(
    getCompanyId(req), req.query.propertyId as string,
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  FOOTFALL DATA
// ═══════════════════════════════════════

router.get('/footfall/daily', asyncHandler(async (req, res) => {
  const data = await mallService.getFootfallDaily(
    getCompanyId(req), req.query.propertyId as string, req.query.date as string,
  );
  res.json({ success: true, data });
}));

router.get('/footfall/trend', asyncHandler(async (req, res) => {
  const data = await mallService.getFootfallTrend(
    getCompanyId(req), req.query.propertyId as string,
    req.query.from as string, req.query.to as string,
  );
  res.json({ success: true, data });
}));

router.get('/footfall/heatmap', asyncHandler(async (req, res) => {
  const data = await mallService.getFootfallHeatmap(
    getCompanyId(req), req.query.propertyId as string,
    req.query.date as string, Number(req.query.hour || 12),
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  DASHBOARD
// ═══════════════════════════════════════

router.get('/dashboard', asyncHandler(async (req, res) => {
  const data = await mallService.getDashboardStats(getCompanyId(req), req.query.propertyId as string);
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  POS INTEGRATION
// ═══════════════════════════════════════

router.get('/pos/config', asyncHandler(async (req, res) => {
  const data = await mallService.getPosConfig(getCompanyId(req), req.query.propertyId as string);
  res.json({ success: true, data });
}));

router.post('/pos/sales', asyncHandler(async (req, res) => {
  const data = await mallService.ingestPosSales(getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.get('/pos/sales-history', asyncHandler(async (req, res) => {
  const data = await mallService.getPosSalesHistory(
    getCompanyId(req), req.query.propertyId as string,
    Number(req.query.month), Number(req.query.year),
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
//  PUBLIC DIRECTORY & INDOOR NAVIGATION (No Auth Required)
// ═══════════════════════════════════════

const PUBLIC_DATA_TTL_MS = 30_000;
const PUBLIC_QR_TTL_MS = 60 * 60_000;

publicRouter.get('/properties/:propertyId/directory', asyncHandler(async (req, res) => {
  const propertyId = String(req.params.propertyId);
  const data = await cachedPublic(`mall:${propertyId}:directory`, PUBLIC_DATA_TTL_MS, () =>
    mallService.getPublicDirectory(propertyId),
  );
  res.set('Cache-Control', 'no-cache');
  res.json({ success: true, data });
}));

// Visitor enquiry -> CRM lead. 5 submissions per IP per 10 minutes.
const enquiryRateLimit = createRateLimiter({ windowMs: 10 * 60_000, max: 5 });
publicRouter.post('/properties/:propertyId/enquiries', enquiryRateLimit, validateRequest(publicEnquirySchema), asyncHandler(async (req, res) => {
  const data = await mallService.createPublicEnquiry(String(req.params.propertyId), req.body);
  res.status(201).json({ success: true, data });
}));

publicRouter.get('/properties/:propertyId/floor-plan', asyncHandler(async (req, res) => {
  const propertyId = String(req.params.propertyId);
  const floor = String(req.query.floor ?? '').slice(0, 80);
  const data = await cachedPublic(`mall:${propertyId}:floor:${floor}`, PUBLIC_DATA_TTL_MS, () =>
    mallService.getPublicFloorPlan(propertyId, floor),
  );
  res.set('Cache-Control', 'no-cache');
  res.json({ success: true, data });
}));

publicRouter.get('/qr', asyncHandler(async (req, res) => {
  const text = String(req.query.text || '').trim();
  if (!text || text.length > 2048) {
    res.status(400).json({ success: false, message: 'Invalid QR text' });
    return;
  }
  const dataUrl = await cachedPublic(`qr:${text}`, PUBLIC_QR_TTL_MS, () =>
    QRCode.toDataURL(text, {
      width: 360,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    }),
  );
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ success: true, data: { dataUrl } });
}));

export const mallRouter = router;
export const publicMallRouter = publicRouter;

