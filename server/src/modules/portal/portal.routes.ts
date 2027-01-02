import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { validateRequest } from '../../middleware/validateRequest';
import { portalService } from './portal.service';
import { portalExtrasService } from './portalExtras.service';
import { shopProfileRequestsService } from '../mall/shopProfileRequests.service';
import { residentsService } from './residents.service';
import { invoicePdfService } from '../billing/pdf.service';
import { webPushService } from '../notifications/services/web-push.service';
import {
  submitMaintenanceSchema, rateTicketSchema,
  createResidentSchema, updateResidentSchema,
  updateProfileSchema, payInvoiceSchema, inviteResidentSchema,
} from './portal.schema';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logoUpload, saveUploadedFileToSpaces } from '../../common/upload';
import { signPhotoUrls } from '../../common/privateFiles';

const p = (req: Request, key: string) => req.params[key] as string;

// ═══════════════════════════════════════════════
// PORTAL ROUTER — /api/v1/portal
// ═══════════════════════════════════════════════
export const portalRouter = Router();

// ── Shared Portal Image Upload (Maintenance photos + Payment slip proofs) ──
const UPLOAD_DIR = path.join(process.cwd(), 'storage', 'portal');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname);
      const name = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}${ext}`;
      cb(null, name);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

const memoryPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

// ────────────────────────────────────────────────
// DASHBOARD
// ────────────────────────────────────────────────

/** GET /portal/dashboard */
portalRouter.get('/dashboard', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const data = await portalService.getDashboardData(req.user!.companyId, req.user!.sub, unitId);
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// TENANT PORTAL PHONE PUSH NOTIFICATIONS (WEB PUSH)
// ────────────────────────────────────────────────

/** GET /portal/push/vapid-key */
portalRouter.get('/push/vapid-key', asyncHandler(async (_req, res) => {
  const data = await webPushService.getPublicKey();
  res.json({ success: true, data });
}));

/** POST /portal/push/subscribe */
portalRouter.post('/push/subscribe', asyncHandler(async (req, res) => {
  const resident = await prisma.resident.findFirst({
    where: { companyId: req.user!.companyId, userId: req.user!.sub, isActive: true },
    select: { id: true },
  });
  if (!resident) {
    throw AppError.forbidden('Phone push notifications are only available for active Tenant Portal users.');
  }
  const endpoint = String(req.body?.endpoint || '').trim();
  const p256dh = String(req.body?.keys?.p256dh || '').trim();
  const auth = String(req.body?.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth) {
    throw AppError.validation('Invalid push subscription payload');
  }
  await webPushService.subscribe(
    req.user!.companyId,
    req.user!.sub,
    { endpoint, keys: { p256dh, auth } },
    req.headers['user-agent'],
  );
  res.status(201).json({ success: true, data: { subscribed: true } });
}));

// ────────────────────────────────────────────────
// INVOICES
// ────────────────────────────────────────────────

/** GET /portal/invoices */
portalRouter.get('/invoices', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const result = await portalService.getInvoices(req.user!.companyId, req.user!.sub, {
    status: req.query.status as string,
    page: parseInt(req.query.page as string) || 1,
    limit: Math.min(parseInt(req.query.limit as string) || 10, 50),
    unitId,
  });
  res.json({ success: true, ...result });
}));

/** GET /portal/utilities/usage — Monthly utility meter usage chart & readings */
portalRouter.get('/utilities/usage', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.getUtilityUsage(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

/** GET /portal/payment-proofs — Tenant's uploaded payment slips */
portalRouter.get('/payment-proofs', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.getTenantPaymentProofs(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

/** POST /portal/invoices/:id/payment-proof — Upload KBZPay / WavePay / Bank transfer slip */
portalRouter.post('/invoices/:id/payment-proof', upload.single('slip'), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) {
    throw AppError.validation('Please upload a payment receipt image');
  }
  const data = await portalExtrasService.submitPaymentProof(
    req.user!.companyId,
    req.user!.sub,
    p(req, 'id'),
    {
      paymentMethod: String(req.body?.paymentMethod || 'bank_transfer'),
      amount: Number(req.body?.amount || 0),
      referenceNo: req.body?.referenceNo,
      notes: req.body?.notes,
      slipUrl: `/api/v1/storage/portal/${file.filename}`,
    },
  );
  res.status(201).json({ success: true, data });
}));

/** GET /portal/invoices/:id/pdf — Stream PDF for an invoice owned by this portal tenant */
portalRouter.get('/invoices/:id/pdf', asyncHandler(async (req, res) => {
  const resident = await prisma.resident.findFirst({
    where: { companyId: req.user!.companyId, userId: req.user!.sub, isActive: true },
    select: { tenantId: true },
  });
  if (!resident?.tenantId) {
    throw AppError.notFound('No active residence found for this user');
  }
  const invoice = await prisma.invoice.findFirst({
    where: {
      id: p(req, 'id'),
      companyId: req.user!.companyId,
      tenantId: resident.tenantId,
    },
    select: { id: true, invoiceNumber: true },
  });
  if (!invoice) {
    throw AppError.notFound('Invoice');
  }

  const pdfBuffer = await invoicePdfService.generatePdfBuffer(invoice.id);
  const fileName = `${(invoice.invoiceNumber || 'invoice').replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Content-Length': pdfBuffer.length,
  });
  res.send(pdfBuffer);
}));

/** GET /portal/invoices/:id/download */
portalRouter.get('/invoices/:id/download', asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { downloadUrl: `/api/v1/portal/invoices/${p(req, 'id')}/pdf` },
  });
}));

/** POST /portal/invoices/:id/pay — Initiate Stripe Checkout */
portalRouter.post('/invoices/:id/pay', validateRequest(payInvoiceSchema), asyncHandler(async (req, res) => {
  const data = await portalService.payInvoice(
    req.user!.companyId, req.user!.sub, p(req, 'id'), req.body.returnUrl,
  );
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// PAYMENTS
// ────────────────────────────────────────────────

/** GET /portal/payments/history */
portalRouter.get('/payments/history', asyncHandler(async (req, res) => {
  const data = await portalService.getPaymentHistory(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// LEASE
// ────────────────────────────────────────────────

/** GET /portal/lease */
portalRouter.get('/lease', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const data = await portalService.getLeaseDetail(req.user!.companyId, req.user!.sub, unitId);
  res.json({ success: true, data });
}));

/** GET /portal/lease/documents */
portalRouter.get('/lease/documents', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const data = await portalService.getLeaseDocuments(req.user!.companyId, req.user!.sub, unitId);
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// MAINTENANCE
// ────────────────────────────────────────────────

/** GET /portal/maintenance */
portalRouter.get('/maintenance', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const data = await portalService.getMaintenanceTickets(req.user!.companyId, req.user!.sub, unitId);
  res.json({ success: true, data });
}));

/** GET /portal/maintenance/:id */
portalRouter.get('/maintenance/:id', asyncHandler(async (req, res) => {
  const data = await portalService.getMaintenanceTicketById(
    req.user!.companyId, req.user!.sub, p(req, 'id'),
  );
  res.json({ success: true, data });
}));

/** POST /portal/maintenance */
portalRouter.post('/maintenance', validateRequest(submitMaintenanceSchema), asyncHandler(async (req, res) => {
  const data = await portalService.submitMaintenanceRequest(
    req.user!.companyId, req.user!.sub, req.body,
  );
  res.status(201).json({ success: true, data });
}));

/** POST /portal/maintenance/:id/rate */
portalRouter.post('/maintenance/:id/rate', validateRequest(rateTicketSchema), asyncHandler(async (req, res) => {
  const data = await portalService.rateTicket(
    req.user!.companyId, req.user!.sub, p(req, 'id'), req.body,
  );
  res.json({ success: true, data });
}));

/** POST /portal/maintenance/:id/photos */
portalRouter.post('/maintenance/:id/photos', upload.array('photos', 5), asyncHandler(async (req, res) => {
  // Verify ticket belongs to user's unit
  const ticket = await portalService.getMaintenanceTicketById(
    req.user!.companyId, req.user!.sub, p(req, 'id'),
  );

  const files = req.files as Express.Multer.File[];
  if (!files || files.length === 0) {
    throw AppError.validation('No photos uploaded');
  }

  const photoData = files.map((f) => ({
    companyId: req.user!.companyId,
    ticketId: ticket.id,
    storageKey: `portal/${f.filename}`,
    url: `/storage/portal/${f.filename}`,
    photoType: 'before',
    caption: null,
    uploadedById: req.user!.sub,
  }));

  await prisma.ticketPhoto.createMany({ data: photoData });
  const photos = await prisma.ticketPhoto.findMany({
    where: { ticketId: ticket.id },
    orderBy: { createdAt: 'desc' },
    take: files.length,
  });

  res.status(201).json({ success: true, data: signPhotoUrls(photos, req.user!.companyId) });
}));

// ────────────────────────────────────────────────
// RESIDENTS
// ────────────────────────────────────────────────

/** GET /portal/residents */
portalRouter.get('/residents', asyncHandler(async (req, res) => {
  const data = await residentsService.findAll(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

/** POST /portal/residents */
portalRouter.post('/residents', validateRequest(createResidentSchema), asyncHandler(async (req, res) => {
  const data = await residentsService.create(req.user!.companyId, req.user!.sub, req.body);
  res.status(201).json({ success: true, data });
}));

/** PUT /portal/residents/:id */
portalRouter.put('/residents/:id', validateRequest(updateResidentSchema), asyncHandler(async (req, res) => {
  const data = await residentsService.update(
    req.user!.companyId, req.user!.sub, p(req, 'id'), req.body,
  );
  res.json({ success: true, data });
}));

/** DELETE /portal/residents/:id */
portalRouter.delete('/residents/:id', asyncHandler(async (req, res) => {
  await residentsService.remove(req.user!.companyId, req.user!.sub, p(req, 'id'));
  res.json({ success: true, data: { message: 'Resident removed' } });
}));

/** POST /portal/residents/:id/invite-portal — Send portal invitation */
portalRouter.post('/residents/:id/invite-portal', validateRequest(inviteResidentSchema), asyncHandler(async (req, res) => {
  const data = await residentsService.inviteToPortal(
    req.user!.companyId, req.user!.sub, p(req, 'id'), req.body.email,
  );
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// PROFILE
// ────────────────────────────────────────────────

/** GET /portal/profile */
portalRouter.get('/profile', asyncHandler(async (req, res) => {
  const data = await portalService.getProfile(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

/** PUT /portal/profile */
portalRouter.put('/profile', validateRequest(updateProfileSchema), asyncHandler(async (req, res) => {
  const data = await portalService.updateProfile(req.user!.companyId, req.user!.sub, req.body);
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// KYC SELF-UPLOAD
// ────────────────────────────────────────────────

/** GET /portal/kyc — Get KYC status and document checklist */
portalRouter.get('/kyc', asyncHandler(async (req, res) => {
  const data = await portalService.getKycStatus(req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

/** POST /portal/kyc/documents — Submit/upload a KYC document */
portalRouter.post('/kyc/documents', asyncHandler(async (req, res) => {
  const data = await portalService.submitKycDocument(req.user!.companyId, req.user!.sub, req.body);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// ADMIN PORTAL BRANDING — /api/v1/admin/portal/branding
// ════════════════════════════════════════════════
export const adminPortalBrandingRouter = Router();

/** GET /admin/portal/branding?propertyId=xxx */
adminPortalBrandingRouter.get('/', asyncHandler(async (req, res) => {
  const propertyId = req.query.propertyId as string;
  if (!propertyId) throw AppError.badRequest('propertyId is required');
  const data = await portalService.getPortalBranding(req.user!.companyId, propertyId);
  res.json({ success: true, data });
}));

/** PUT /admin/portal/branding?propertyId=xxx */
adminPortalBrandingRouter.put('/', asyncHandler(async (req, res) => {
  const propertyId = req.query.propertyId as string;
  if (!propertyId) throw AppError.badRequest('propertyId is required');
  const data = await portalService.updatePortalBranding(req.user!.companyId, propertyId, req.body);
  res.json({ success: true, data });
}));

/** POST /admin/portal/branding/logo — Upload custom portal logo */
adminPortalBrandingRouter.post('/logo', logoUpload.single('logo'), asyncHandler(async (req, res) => {
  if (!req.file) throw AppError.validation('No logo image uploaded');
  const logoUrl = await saveUploadedFileToSpaces(req.file, 'logos');
  res.json({ success: true, data: { logoUrl } });
}));

// ════════════════════════════════════════════════
// ADMIN ACCESS CARDS — /api/v1/admin/access-cards
// ════════════════════════════════════════════════
export const adminAccessCardsRouter = Router();

/** GET /admin/access-cards — List with filters */
adminAccessCardsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await portalService.getAccessCards(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
    residentId: req.query.residentId as string,
    status: req.query.status as string,
    cardType: req.query.cardType as string,
    search: req.query.search as string,
    page: parseInt(req.query.page as string) || 1,
    limit: Math.min(parseInt(req.query.limit as string) || 25, 50),
  });
  res.json({ success: true, ...data });
}));

/** GET /admin/access-cards/residents — Active residents for a property (used by Issue Card modal) */
adminAccessCardsRouter.get('/residents', asyncHandler(async (req, res) => {
  const companyId = req.user!.companyId;
  const propertyId = req.query.propertyId as string | undefined;
  const limit = Math.min(Number(req.query.limit) || 200, 500);

  const rows = await prisma.resident.findMany({
    where: {
      companyId,
      isActive: true,
      ...(propertyId ? { unit: { propertyId } } : {}),
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      residentType: true,
      unit: { select: { unitNumber: true } },
      tenant: {
        select: {
          leases: {
            where: { status: 'active' },
            orderBy: { endDate: 'desc' },
            take: 1,
            select: { endDate: true },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  const data = rows.map((r) => {
    const endDate = r.tenant?.leases?.[0]?.endDate;
    return {
      id: r.id,
      firstName: r.firstName,
      lastName: r.lastName,
      residentType: r.residentType,
      unit: r.unit,
      leaseEndDate: endDate ? new Date(endDate).toISOString().split('T')[0] : null,
    };
  });

  res.json({ success: true, data });
}));

/** GET /admin/access-cards/stats — Summary stats */
adminAccessCardsRouter.get('/stats', asyncHandler(async (req, res) => {
  const data = await portalService.getAccessCardStats(req.user!.companyId);
  res.json({ success: true, data });
}));

/** POST /admin/access-cards — Issue new card */
adminAccessCardsRouter.post('/', asyncHandler(async (req, res) => {
  const data = await portalService.issueAccessCard(req.user!.companyId, req.user!.sub, req.body);
  res.status(201).json({ success: true, data });
}));

/** PUT /admin/access-cards/:id — Update card (status/notes/expiry) */
adminAccessCardsRouter.put('/:id', asyncHandler(async (req, res) => {
  const data = await portalService.updateAccessCard(req.user!.companyId, req.params.id as string, req.body);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// ADMIN QUICK ACTIONS — /api/v1/admin/portal/quick-actions
// ════════════════════════════════════════════════
export const adminQuickActionsRouter = Router();

/** GET /admin/portal/quick-actions */
adminQuickActionsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await portalService.getQuickActions(
    req.user!.companyId,
    req.query.propertyId as string | undefined,
  );
  res.json({ success: true, data });
}));

/** POST /admin/portal/quick-actions */
adminQuickActionsRouter.post('/', asyncHandler(async (req, res) => {
  const data = await portalService.createQuickAction(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

/** PUT /admin/portal/quick-actions/:id */
adminQuickActionsRouter.put('/:id', asyncHandler(async (req, res) => {
  const data = await portalService.updateQuickAction(req.user!.companyId, req.params.id as string, req.body);
  res.json({ success: true, data });
}));

/** DELETE /admin/portal/quick-actions/:id */
adminQuickActionsRouter.delete('/:id', asyncHandler(async (req, res) => {
  await portalService.deleteQuickAction(req.user!.companyId, req.params.id as string);
  res.json({ success: true });
}));

// ════════════════════════════════════════════════
// PORTAL SESSION TRACKING — on portalRouter
// ════════════════════════════════════════════════

/** POST /portal/session/start — Track portal session start */
portalRouter.post('/session/start', asyncHandler(async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '';
  const ua = req.headers['user-agent'] || '';
  const data = await portalService.startSession(req.user!.companyId, req.user!.sub, {
    ipAddress: ip,
    userAgent: ua,
  });
  res.status(201).json({ success: true, data: { sessionId: data.id } });
}));

/** POST /portal/session/:id/heartbeat — Increment page count */
portalRouter.post('/session/:id/heartbeat', asyncHandler(async (req, res) => {
  await portalService.heartbeatSession(req.params.id as string, req.user!.companyId, req.user!.sub);
  res.json({ success: true });
}));

/** POST /portal/session/end — End session */
portalRouter.post('/session/:id/end', asyncHandler(async (req, res) => {
  await portalService.endSession(req.params.id as string, req.user!.companyId, req.user!.sub);
  res.json({ success: true });
}));

/** POST /portal/app/heartbeat — Track PWA install status, live online presence & active minutes */
portalRouter.post('/app/heartbeat', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.recordAppHeartbeat(
    req.user!.companyId,
    req.user!.sub,
    {
      isInstalled: Boolean(req.body?.isInstalled),
      platform: req.body?.platform,
      deltaSeconds: req.body?.deltaSeconds,
      isNewSession: Boolean(req.body?.isNewSession),
      userAgent: req.headers['user-agent'],
    },
  );
  res.json({ success: true, data });
}));

// ────────────────────────────────────────────────
// TENANT SELF-SERVICE SHOP PROFILES
// ────────────────────────────────────────────────

/** GET /portal/shop-profiles — List tenant's leased units with published ShopProfile & pending/latest request */
portalRouter.get('/shop-profiles', asyncHandler(async (req, res) => {
  const unitId = typeof req.query.unitId === 'string' && req.query.unitId.trim() ? req.query.unitId.trim() : undefined;
  const data = await shopProfileRequestsService.listForPortalTenant(req.user!.companyId, req.user!.sub, unitId);
  res.json({ success: true, data });
}));

/** POST /portal/shop-profiles/:unitId/request — Submit shop profile changes for Admin approval */
portalRouter.post('/shop-profiles/:unitId/request', memoryPhotoUpload.single('photo'), asyncHandler(async (req, res) => {
  const data = await shopProfileRequestsService.submitPortalRequest(
    req.user!.companyId,
    req.user!.sub,
    p(req, 'unitId'),
    {
      brandName: req.body?.brandName,
      tradeCategory: req.body?.tradeCategory,
      tradeSubcategory: req.body?.tradeSubcategory,
      description: req.body?.description,
      openingHours: req.body?.openingHours,
      contactPhone: req.body?.contactPhone,
      viberNumber: req.body?.viberNumber,
      facebookUrl: req.body?.facebookUrl,
      removePhoto: req.body?.removePhoto === 'true' || req.body?.removePhoto === true,
    },
    req.file,
  );
  res.status(201).json({ success: true, data });
}));

/** DELETE /portal/shop-profiles/requests/:requestId — Withdraw own pending shop profile request */
portalRouter.delete('/shop-profiles/requests/:requestId', asyncHandler(async (req, res) => {
  const data = await shopProfileRequestsService.cancelPortalRequest(
    req.user!.companyId,
    req.user!.sub,
    p(req, 'requestId'),
  );
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// ADMIN SESSION ANALYTICS — /api/v1/admin/portal/analytics
// ════════════════════════════════════════════════
export const adminPortalAnalyticsRouter = Router();

/** GET /admin/portal/analytics */
adminPortalAnalyticsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await portalService.getSessionAnalytics(req.user!.companyId, {
    startDate: req.query.startDate as string,
    endDate: req.query.endDate as string,
    propertyId: req.query.propertyId as string,
  });
  res.json({ success: true, data });
}));

/** GET /admin/portal/analytics/app-monitor — Tenant PWA install, online status & active minutes */
adminPortalAnalyticsRouter.get('/app-monitor', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.getAdminAppMonitor(
    req.user!.companyId,
    req.query.propertyId as string | undefined,
  );
  res.json({ success: true, data });
}));

/** POST /admin/portal/analytics/send-push — Broadcast push notification to all, by floor, or selected tenants */
adminPortalAnalyticsRouter.post('/send-push', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.sendAdminPortalPush(req.user!.companyId, {
    targetType: req.body?.targetType,
    propertyId: req.body?.propertyId,
    floorNumber: req.body?.floorNumber !== undefined && req.body?.floorNumber !== '' ? Number(req.body.floorNumber) : undefined,
    tenantId: req.body?.tenantId,
    userId: req.body?.userId,
    userIds: Array.isArray(req.body?.userIds) ? req.body.userIds : undefined,
    title: req.body?.title,
    body: req.body?.body,
  });
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// ADMIN PORTAL PAYMENT PROOFS — /api/v1/admin/portal/payment-proofs
// ════════════════════════════════════════════════
export const adminPortalPaymentProofsRouter = Router();

/** GET /admin/portal/payment-proofs */
adminPortalPaymentProofsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await portalExtrasService.getAdminPaymentProofs(
    req.user!.companyId,
    req.query.status as string | undefined,
  );
  res.json({ success: true, data });
}));

/** POST /admin/portal/payment-proofs/:id/review */
adminPortalPaymentProofsRouter.post('/:id/review', asyncHandler(async (req, res) => {
  const action = req.body?.action === 'reject' ? 'reject' : 'approve';
  const data = await portalExtrasService.reviewPaymentProof(
    req.user!.companyId,
    req.user!.sub,
    p(req, 'id'),
    action,
    req.body?.reviewNote,
  );
  res.json({ success: true, data });
}));
