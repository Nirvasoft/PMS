import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './common/config';
import { logger } from './common/logger';
import { prisma, connectDatabase, disconnectDatabase } from './common/database';
import { disconnectRedis } from './common/redis';
import { authMiddleware, requestContextMiddleware, errorHandler, tenantContextMiddleware, propertyAccessGuard, getUserFloorScope } from './middleware';
import { requirePermission } from './modules/auth/guards/roleGuard';
import { MODULE_GUARDS } from './modules/auth/guards/moduleAccessGuards';
import { apiKeyAuth } from './middleware/apiKeyAuth';
import { initSocketIO, closeSocketIO } from './common/socket';
import { closePdfBrowser } from './modules/billing/pdf.service';
import { startSlaEscalationJob } from './common/slaEscalation';
import { startWorkflowDelayResumeJob } from './common/workflowDelayResume';
import { authRouter } from './modules/auth/auth.routes';
import { adminRouter } from './modules/admin/admin.routes';
import { usersRouter, rolesRouter, roleTemplatesRouter, permissionsRouter, departmentsRouter, positionsRouter } from './modules/users/users.routes';
import { invitationsRouter } from './modules/users/invitations.routes';
import { companyRouter, branchesRouter, regionsRouter, businessUnitsRouter } from './modules/organization/organization.routes';
import { sequenceRouter } from './modules/organization/sequence.routes';
import { propertiesRouter, facilityTypesRouter, floorSetupRouter, rentalRateSetupRouter } from './modules/properties/properties.routes';
import { seedPropertyTypes } from './modules/properties/properties.service';
import { towersRouter, unitsRouter, unitTypesRouter } from './modules/units/units.routes';
import { meterRecordsRouter, meterRecordsReportRouter } from './modules/meterRecords/meterRecords.routes';
import { generalImportRouter } from './modules/generalImport/generalImport.routes';
import { seedUnitTypes } from './modules/units/units.service';
import { tenantsRouter, kycRequirementsRouter } from './modules/tenants/tenants.routes';
import { leasesRouter, leaseTemplatesRouter, leaseClausesRouter } from './modules/leases/leases.routes';
import { workflowDefinitionsRouter, workflowInstancesRouter, workflowTasksRouter } from './modules/workflow/workflow.routes';
import { notificationsRouter, templatesRouter } from './modules/notifications/notifications.routes';
import { documentsRouter, documentFoldersRouter, sharedDocumentsRouter } from './modules/documents/documents.routes';
import { dashboardRouter, reportsRouter } from './modules/dashboard/dashboard.routes';
import { dashboardService } from './modules/dashboard/dashboard.service';
import { leadsRouter, campaignsRouter, calendarRouter } from './modules/crm/crm.routes';
import {
  parkingTypesRouter, parkingZonesRouter, parkingSlotsRouter, parkingAllocationsRouter,
  parkingVehiclesRouter, tenantVehiclesRouter, visitorPassesRouter, parkingRfidRouter,
  parkingZonesAllRouter, parkingSlotsAllRouter,
} from './modules/parking/parking.routes';
import { requireFeature } from './common/featureFlags';
import {
  chargeCategoriesRouter, chargeTypesRouter, billingSchedulesRouter, invoicesRouter,
  billingRunRouter, penaltyConfigsRouter, taxConfigsRouter, meterSetupRouter, currencyRatesRouter,
} from './modules/billing/billing.routes';

import {
  receiptsRouter, arReportsRouter, refundsRouter,
  tenantCreditsRouter, tenantStatementRouter, creditsRouter,
} from './modules/ar/ar.routes';
import {
  apInvoicesRouter, paymentVouchersRouter,
  expensesRouter as apExpensesRouter, apReportsRouter,
} from './modules/ap/ap.routes';
import { glRouter } from './modules/gl/gl.routes';
import { budgetsRouter, assetsRouter } from './modules/assets/assets.routes';
import { bankingRouter, stripeWebhookRouter } from './modules/banking/banking.routes';
import {
  maintenanceTicketsRouter, maintenanceWorkOrdersRouter,
  maintenanceTechniciansRouter, maintenanceCategoriesRouter,
  maintenanceStatsRouter, maintenanceSlaConfigsRouter, maintenanceSlaReportRouter,
} from './modules/maintenance/maintenance.routes';
import { categoriesService as maintenanceCategoriesService } from './modules/maintenance/categories.service';
import { startSlaMonitorJob } from './modules/maintenance/cron/slaMonitor.job';
import { startTicketLifecycleJobs } from './modules/maintenance/cron/ticketLifecycle.job';
import { pmSchedulesRouter, pmWorkOrdersRouter, pmUpcomingRouter } from './modules/preventive-maintenance/pm.routes';
import { facilityAssetsRouter, facilityCamRouter, facilityStatsRouter, facilityUtilityRouter } from './modules/facility/facility.routes';
import { inventoryRoutes } from './modules/inventory/inventory.routes';
import { housekeepingRoutes } from './modules/housekeeping/housekeeping.routes';
import { startHousekeepingTaskCron } from './modules/housekeeping/cron/taskGenerator.job';
import { startFootfallSyncJob } from './modules/mall/cron/footfallSync.job';
import { startSmartMeterPollingJob } from './modules/condo/cron/meterPolling.job';
import { startMeterOfflineCheckJob } from './modules/condo/cron/meterOfflineCheck.job';
import { startWebhookRetryJob } from './common/webhookRetry';
import { startPermissionOverrideExpiryJob } from './modules/users/cron/permissionOverrideExpiry.job';
import { startNotificationQueueJob, stopNotificationQueueJob } from './modules/notifications/cron/notificationQueue.job';
import { startScheduledNotificationJob } from './modules/notifications/cron/scheduledNotification.job';
import { startViewingReminderJob } from './modules/crm/cron/viewingReminder.job';
import { securityRoutes } from './modules/security/security.routes';
import { portalRouter, adminQuickActionsRouter, adminPortalAnalyticsRouter, adminAccessCardsRouter, adminPortalBrandingRouter, adminPortalPaymentProofsRouter } from './modules/portal/portal.routes';
import { backupRouter } from './modules/backup/backup.routes';
import { dataBackupService } from './modules/backup/backup.service';
import { dataMaintenanceRouter } from './modules/dataMaintenance/dataMaintenance.routes';
import { visitorsRouter, publicVisitorsRouter, portalVisitorsRouter, blacklistRouter } from './modules/visitors/visitors.routes';
import { facilitiesRouter, bookingRulesRouter, portalBookingsRouter, adminFacilityBookingsRouter } from './modules/facility-booking/booking.routes';
import { portalCommunityRouter, adminCommunityRouter } from './modules/community/community.routes';
import { tenantPortalGuard } from './modules/auth/guards/tenantPortalGuard';
import { mallRouter, publicMallRouter } from './modules/mall/mall.routes';
import { condoRouter } from './modules/condo/condo.routes';
import { biRouter } from './modules/bi/bi.routes';
import { integrationsRouter, developerRouter } from './modules/integrations/integrations.routes';
import { bmsRouter } from './modules/integrations/bms.routes';
import { cronJobsRouter } from './modules/system/cronJobs.routes';
import { aiRouter } from './modules/ai/ai.routes';
import { searchRouter } from './modules/search/search.routes';
import { cronManager } from './common/cronManager.service';
import { stopAllRegisteredCrons } from './common/cronRegistry';
import { privateFilesRouter } from './common/privateFiles';

async function bootstrap() {
  const app = express();
  const httpServer = http.createServer(app);
  // Prevent 502/503 upstream connection resets behind DigitalOcean / Cloudflare proxies
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 600_000;

  // Trust reverse proxy hops in production (e.g. DigitalOcean App Platform / Cloudflare)
  // while keeping local direct connections immune to client-spoofed forwarding headers.
  const trustProxyHops =
    process.env.TRUST_PROXY_HOPS !== undefined
      ? Number(process.env.TRUST_PROXY_HOPS)
      : process.env.NODE_ENV === 'production'
        ? 1
        : 0;
  app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops > 0 ? trustProxyHops : false);

  // Global middleware
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  app.use(cors({
    origin: config.frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Property-Id', 'X-Device-Fingerprint'],
  }));
  app.use(requestContextMiddleware);
  // Stripe webhook MUST be mounted BEFORE express.json() so route-level express.raw() receives
  // the unmodified byte Buffer required for Stripe HMAC-SHA256 signature verification.
  app.use('/api/v1/webhooks', stripeWebhookRouter);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Serve ONLY explicitly allowlisted public static directories BEFORE auth middleware.
  // Private assets (database backups in private-storage/backups, vault documents in uploads/documents/{companyId},
  // lease PDFs, portal payment slips, maintenance photos, workflow attachments) are NEVER served statically;
  // they are served exclusively via authenticated endpoints or short-lived HMAC-signed URLs (/api/v1/private-files).
  const staticCacheOpts = {
    maxAge: '7d',
    etag: true,
    lastModified: true,
    setHeaders: (res: express.Response) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  };
  const publicUploadDirs: Array<{ urlSubpath: string; diskSubpath: string }> = [
    { urlSubpath: 'avatars', diskSubpath: 'avatars' },
    { urlSubpath: 'logos', diskSubpath: 'logos' },
    { urlSubpath: 'units', diskSubpath: 'units' },
    { urlSubpath: 'floor-plans', diskSubpath: 'floor-plans' },
    // Public property gallery/cover photos uploaded via propertiesService.uploadPhotos
    { urlSubpath: 'documents/photos', diskSubpath: path.join('documents', 'photos') },
  ];
  for (const { urlSubpath, diskSubpath } of publicUploadDirs) {
    const dir = path.join(process.cwd(), 'uploads', diskSubpath);
    app.use(`/uploads/${urlSubpath}`, express.static(dir, staticCacheOpts));
    app.use(`/api/v1/uploads/${urlSubpath}`, express.static(dir, staticCacheOpts));
  }
  app.use('/seed-photos', express.static(path.join(process.cwd(), 'public/seed-photos'), staticCacheOpts));
  app.use('/api/v1/seed-photos', express.static(path.join(process.cwd(), 'public/seed-photos'), staticCacheOpts));
  // Short-lived HMAC-signed private file streaming (verifies signature + expiry + directory containment)
  app.use('/api/v1/private-files', privateFilesRouter);
  app.get(
    ['/uploads/units/:propertyId/:unitId/:filename', '/api/v1/uploads/units/:propertyId/:unitId/:filename'],
    async (req, res) => {
      try {
        const propertyId = String(req.params.propertyId || '');
        const unitId = String(req.params.unitId || '');
        const filename = String(req.params.filename || '');
        const { resolveSafeUnitPhotoPath, getUnitPhotoBlob } = await import('./common/unitPhotoStore');
        const safePath = resolveSafeUnitPhotoPath(propertyId, unitId, filename);
        if (!safePath) {
          res.status(404).end();
          return;
        }
        const blob = await getUnitPhotoBlob(unitId, safePath.safeFilename);
        if (!blob) {
          res.status(404).end();
          return;
        }
        const isUnsafeActive = /svg|html|xml|script/i.test(blob.mimeType) || /\.(svgz?|html?|xhtml|xml)$/i.test(blob.filename);
        const fsPromises = await import('fs/promises');
        fsPromises.mkdir(safePath.uploadDir, { recursive: true })
          .then(() => fsPromises.writeFile(safePath.filePath, blob.buffer))
          .catch(() => {});
        res.setHeader('Cache-Control', 'public, max-age=604800');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (isUnsafeActive) {
          res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
          res.setHeader('Content-Disposition', `attachment; filename="${safePath.safeFilename}"`);
          res.setHeader('Content-Type', 'application/octet-stream');
        } else {
          res.setHeader('Content-Type', blob.mimeType);
        }
        res.send(blob.buffer);
      } catch {
        res.status(404).end();
      }
    },
  );
  // Block any unauthenticated PUT/write or non-allowlisted static path under /uploads, /storage, /seed-photos
  app.use(['/uploads', '/api/v1/uploads', '/storage', '/api/v1/storage', '/seed-photos', '/api/v1/seed-photos'], (req, res, next) => {
    // Allow authenticated unit floor-plan backfill PUT to pass through to authMiddleware + RBAC below
    if (
      req.method === 'PUT' &&
      /^\/units\/[^/]+\/[^/]+\/[^/]+$/.test(req.path) &&
      (req.baseUrl === '/api/v1/uploads' || req.baseUrl === '/uploads')
    ) {
      next();
      return;
    }
    res.status(404).end();
  });

  // Public API routes (no auth required)
  const serverVersion = (() => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as { version?: string };
      return pkg.version || '2.17.0';
    } catch {
      return '2.17.0';
    }
  })();
  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString(), version: serverVersion });
  });
  app.use('/api/v1/shared/documents', sharedDocumentsRouter);
  app.use('/api/v1/public/mall', publicMallRouter);
  app.use('/api/v1/visitors', publicVisitorsRouter);

  app.use(authMiddleware);
  app.use(apiKeyAuth()); // Validate pms_sk_* API keys (after JWT passthrough)
  app.use(tenantContextMiddleware);

  // Authenticated & RBAC-protected unit floor-plan backfill PUT (strict UUID + ownership + raster/PDF magic-byte checks; SVG blocked)
  app.put(
    ['/uploads/units/:propertyId/:unitId/:filename', '/api/v1/uploads/units/:propertyId/:unitId/:filename'],
    requirePermission('unit.update', 'mall-shops.write'),
    propertyAccessGuard,
    express.raw({ type: ['image/*', 'application/pdf', 'application/octet-stream'], limit: '10mb' }),
    async (req, res) => {
      try {
        const propertyId = String(req.params.propertyId || '');
        const unitId = String(req.params.unitId || '');
        const filename = String(req.params.filename || '');
        const body = req.body;
        const {
          resolveSafeUnitPhotoPath,
          detectSafeUnitPhotoMime,
          getUnitPhotoBlob,
          saveUnitPhotoBlob,
        } = await import('./common/unitPhotoStore');
        const safePath = resolveSafeUnitPhotoPath(propertyId, unitId, filename);
        const verifiedMime = Buffer.isBuffer(body) && body.length > 0 ? detectSafeUnitPhotoMime(body) : null;
        if (!safePath || !verifiedMime) {
          res.status(400).json({
            success: false,
            errors: [{ code: 'INVALID_UNIT_PHOTO', message: 'Invalid unit photo path or unsupported file type' }],
          });
          return;
        }
        // Verify tenant + property ownership and floor scope before persisting
        const unit = await prisma.unit.findFirst({
          where: { id: unitId, propertyId, companyId: req.user!.companyId, deletedAt: null },
          select: { id: true, floorNumber: true },
        });
        if (!unit) {
          res.status(404).json({
            success: false,
            errors: [{ code: 'NOT_FOUND', message: 'Unit not found' }],
          });
          return;
        }
        const floorScope = await getUserFloorScope(req.user!.sub);
        if (floorScope && floorScope.length > 0 && (unit.floorNumber == null || !floorScope.includes(unit.floorNumber))) {
          res.status(403).json({
            success: false,
            errors: [{ code: 'FORBIDDEN', message: 'Access to this floor is not allowed' }],
          });
          return;
        }

        const existing = await getUnitPhotoBlob(unitId, safePath.safeFilename);
        if (!existing) {
          await saveUnitPhotoBlob(propertyId, unitId, safePath.safeFilename, verifiedMime, body);
        }
        const fsPromises = await import('fs/promises');
        await fsPromises.mkdir(safePath.uploadDir, { recursive: true });
        await fsPromises.writeFile(safePath.filePath, existing ? existing.buffer : body);
        res.status(200).json({ ok: true });
      } catch {
        res.status(500).end();
      }
    },
  );

  // Routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/ai', aiRouter);
  app.use('/api/v1/search', MODULE_GUARDS.search, searchRouter);

  // Module 1.2 — User & Role Management
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/roles', rolesRouter);
  app.use('/api/v1/role-templates', roleTemplatesRouter);
  app.use('/api/v1/permissions', permissionsRouter);
  app.use('/api/v1/departments', departmentsRouter);
  app.use('/api/v1/positions', positionsRouter);
  app.use('/api/v1/invitations', invitationsRouter);

  // Module 1.3 — Organization Management
  app.use('/api/v1/company', companyRouter);
  app.use('/api/v1/sequences', MODULE_GUARDS.sequences, sequenceRouter);
  app.use('/api/v1/branches', branchesRouter);
  app.use('/api/v1/regions', regionsRouter);
  app.use('/api/v1/business-units', businessUnitsRouter);

  // Module 2.1 — Property Management (Phase 2)
  app.use('/api/v1/properties', propertiesRouter);
  app.use('/api/v1/facility-types', facilityTypesRouter);
  app.use('/api/v1/floor-setup', floorSetupRouter);
  app.use('/api/v1/rental-rate-setup', rentalRateSetupRouter);

  // Module 2.2 — Tower, Block & Unit Management (Phase 2)
  app.use('/api/v1/properties/:propertyId/towers', towersRouter);
  app.use('/api/v1/properties/:propertyId/units',  unitsRouter);
  app.use('/api/v1/unit-types', unitTypesRouter);
  app.use('/api/v1/properties/:propertyId/meter-records', meterRecordsRouter);
  app.use('/api/v1/meter-records', meterRecordsReportRouter);
  app.use('/api/v1/properties/:propertyId/general-import', generalImportRouter);

  // Module 2.3 — Tenant Management (Phase 2)
  // Mount specific /tenants/:tenantId/vehicles before /tenants so Parking staff don't hit tenant write guard
  app.use('/api/v1/tenants/:tenantId/vehicles', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, tenantVehiclesRouter);
  app.use('/api/v1/tenants', MODULE_GUARDS.tenants, tenantsRouter);
  app.use('/api/v1/kyc-requirements', MODULE_GUARDS.kycRequirements, kycRequirementsRouter);

  // Module 2.4 — Lease Management (Phase 2)
  app.use('/api/v1/leases', requireFeature('leasingEnabled'), MODULE_GUARDS.leases, leasesRouter);
  app.use('/api/v1/lease-templates', requireFeature('leasingEnabled'), MODULE_GUARDS.leases, leaseTemplatesRouter);
  app.use('/api/v1/lease-clauses', requireFeature('leasingEnabled'), MODULE_GUARDS.leases, leaseClausesRouter);

  // Module 1.4 — Workflow Engine
  app.use('/api/v1/workflow-definitions', requireFeature('workflowEnabled'), MODULE_GUARDS.workflowDefinitions, workflowDefinitionsRouter);
  app.use('/api/v1/workflow-instances', requireFeature('workflowEnabled'), MODULE_GUARDS.workflowInstances, workflowInstancesRouter);
  app.use('/api/v1/workflow-tasks', requireFeature('workflowEnabled'), MODULE_GUARDS.workflowTasks, workflowTasksRouter);

  // Module 1.5 — Notification Center
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/notification-templates', templatesRouter);

  // Module 1.6 — Document Management
  app.use('/api/v1/documents', requireFeature('documentVaultEnabled'), MODULE_GUARDS.documents, documentsRouter);
  app.use('/api/v1/document-folders', requireFeature('documentVaultEnabled'), MODULE_GUARDS.documents, documentFoldersRouter);

  // Module 1.7 — Dashboard & Analytics
  app.use('/api/v1/dashboard', MODULE_GUARDS.dashboard, dashboardRouter);
  app.use('/api/v1/reports', MODULE_GUARDS.reports, reportsRouter);

  // Module 2.5 — CRM & Leasing
  app.use('/api/v1/leads', requireFeature('crmEnabled'), MODULE_GUARDS.crmLeads, leadsRouter);
  app.use('/api/v1/marketing-campaigns', requireFeature('crmEnabled'), MODULE_GUARDS.crmCampaigns, campaignsRouter);
  app.use('/api/v1/crm/google-calendar', requireFeature('crmEnabled'), MODULE_GUARDS.crmLeads, calendarRouter);

  // Module 2.6 — Parking Management
  app.use('/api/v1/properties/:propertyId/parking/types', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingTypesRouter);
  app.use('/api/v1/properties/:propertyId/parking/zones', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingZonesRouter);
  app.use('/api/v1/properties/:propertyId/parking/slots', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingSlotsRouter);
  app.use('/api/v1/parking/zones', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingZonesAllRouter);
  app.use('/api/v1/parking/slots', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingSlotsAllRouter);
  app.use('/api/v1/parking/allocations', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingAllocationsRouter);
  app.use('/api/v1/parking/vehicles', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingVehiclesRouter);
  app.use('/api/v1/parking/visitor-passes', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, visitorPassesRouter);
  app.use('/api/v1/properties/:propertyId/parking/rfid/events', requireFeature('parkingEnabled'), MODULE_GUARDS.parking, parkingRfidRouter);

  // Module 3.1 — Billing Engine
  app.use('/api/v1/billing/charge-categories', MODULE_GUARDS.chargeCategories, chargeCategoriesRouter);
  app.use('/api/v1/billing/charge-types', MODULE_GUARDS.chargeTypes, chargeTypesRouter);
  app.use('/api/v1/billing/meter-setup', MODULE_GUARDS.meterSetup, meterSetupRouter);
  app.use('/api/v1/billing/currency-rates', MODULE_GUARDS.currencyRates, currencyRatesRouter);
  app.use('/api/v1/billing/schedules', MODULE_GUARDS.billingSchedules, billingSchedulesRouter);
  app.use('/api/v1/invoices', MODULE_GUARDS.invoices, invoicesRouter);
  app.use('/api/v1/billing/run', MODULE_GUARDS.billingRun, billingRunRouter);
  app.use('/api/v1/billing/penalty-configs', MODULE_GUARDS.billingSettings, penaltyConfigsRouter);
  app.use('/api/v1/billing/tax-configs', MODULE_GUARDS.billingSettings, taxConfigsRouter);

  // Module 3.2 — Accounts Receivable
  app.use('/api/v1/receipts', MODULE_GUARDS.arReceipts, receiptsRouter);
  app.use('/api/v1/ar', MODULE_GUARDS.arReports, arReportsRouter);
  app.use('/api/v1/refunds', MODULE_GUARDS.arRefunds, refundsRouter);
  app.use('/api/v1/tenants', MODULE_GUARDS.arCredits, tenantCreditsRouter);
  app.use('/api/v1/credits', MODULE_GUARDS.arCredits, creditsRouter);
  app.use('/api/v1/tenants', MODULE_GUARDS.arStatement, tenantStatementRouter);

  // Module 3.3 — Accounts Payable
  app.use('/api/v1/ap/invoices', MODULE_GUARDS.apInvoices, apInvoicesRouter);
  app.use('/api/v1/ap/payment-vouchers', MODULE_GUARDS.apVouchers, paymentVouchersRouter);
  app.use('/api/v1/expenses', MODULE_GUARDS.apExpenses, apExpensesRouter);
  app.use('/api/v1/ap', MODULE_GUARDS.apReports, apReportsRouter);

  // Module 3.4 — General Ledger
  app.use('/api/v1/gl', MODULE_GUARDS.gl, glRouter);

  // Module 3.5 — Budgets & Assets
  app.use('/api/v1/budgets', MODULE_GUARDS.budgets, budgetsRouter);
  app.use('/api/v1/assets', MODULE_GUARDS.assets, assetsRouter);

  // Module 3.6 — Banking & Reconciliation
  app.use('/api/v1/banking', MODULE_GUARDS.banking, bankingRouter);

  // Module 4.1 — Maintenance Management
  app.use('/api/v1/maintenance/tickets', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceTicketsRouter);
  app.use('/api/v1/maintenance/work-orders', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceWorkOrdersRouter);
  app.use('/api/v1/maintenance/technicians', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceTechniciansRouter);
  app.use('/api/v1/maintenance/categories', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceCategoriesRouter);
  app.use('/api/v1/maintenance/stats', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceStatsRouter);
  app.use('/api/v1/maintenance/sla-configs', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceSlaConfigsRouter);
  app.use('/api/v1/maintenance/sla-report', requireFeature('maintenanceEnabled'), MODULE_GUARDS.maintenance, maintenanceSlaReportRouter);

  // Module 4.2 — Preventive Maintenance
  app.use('/api/v1/pm/schedules', requireFeature('maintenanceEnabled'), MODULE_GUARDS.pm, pmSchedulesRouter);
  app.use('/api/v1/pm/work-orders', requireFeature('maintenanceEnabled'), MODULE_GUARDS.pm, pmWorkOrdersRouter);
  app.use('/api/v1/pm/upcoming', requireFeature('maintenanceEnabled'), MODULE_GUARDS.pm, pmUpcomingRouter);

  // Module 4.3 — Facility Management
  app.use('/api/v1/facility/assets', requireFeature('maintenanceEnabled'), MODULE_GUARDS.facility, facilityAssetsRouter);
  app.use('/api/v1/facility/cam-costs', requireFeature('maintenanceEnabled'), MODULE_GUARDS.facility, facilityCamRouter);
  app.use('/api/v1/facility/stats', requireFeature('maintenanceEnabled'), MODULE_GUARDS.facility, facilityStatsRouter);
  app.use('/api/v1/facility/utility-systems', requireFeature('maintenanceEnabled'), MODULE_GUARDS.facility, facilityUtilityRouter);

  // Module 4.4 — Inventory & Store Management
  const inv = inventoryRoutes(prisma);
  app.use('/api/v1/inventory/stores', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.storesRouter);
  app.use('/api/v1/inventory/items', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.itemsRouter);
  app.use('/api/v1/inventory/stock-levels', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.stockRouter);
  app.use('/api/v1/inventory/movements', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.movementsRouter);
  app.use('/api/v1/inventory/stats', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.statsRouter);
  app.use('/api/v1/inventory/purchase-requisitions', requireFeature('maintenanceEnabled'), MODULE_GUARDS.inventory, inv.prRouter);

  // Module 4.5 — Housekeeping Management
  const hk = housekeepingRoutes(prisma);
  app.use('/api/v1/housekeeping/zones', requireFeature('maintenanceEnabled'), MODULE_GUARDS.housekeeping, hk.zonesRouter);
  app.use('/api/v1/housekeeping/schedules', requireFeature('maintenanceEnabled'), MODULE_GUARDS.housekeeping, hk.schedulesRouter);
  app.use('/api/v1/housekeeping/tasks', requireFeature('maintenanceEnabled'), MODULE_GUARDS.housekeeping, hk.tasksRouter);
  app.use('/api/v1/housekeeping/inspections', requireFeature('maintenanceEnabled'), MODULE_GUARDS.housekeeping, hk.inspectionsRouter);
  app.use('/api/v1/housekeeping/stats', requireFeature('maintenanceEnabled'), MODULE_GUARDS.housekeeping, hk.statsRouter);

  // Module 4.6 — Security Management
  const sec = securityRoutes(prisma);
  app.use('/api/v1/security/incidents', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.incidentsRouter);
  app.use('/api/v1/security/patrol/checkpoints', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.checkpointsRouter);
  app.use('/api/v1/security/patrol/schedules', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.patrolSchedulesRouter);
  app.use('/api/v1/security/patrol/logs', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.patrolLogsRouter);
  app.use('/api/v1/security/patrol/scan', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.scanRouter);
  app.use('/api/v1/security/stats', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.statsRouter);
  app.use('/api/v1/security/access-events', requireFeature('maintenanceEnabled'), MODULE_GUARDS.security, sec.accessEventsRouter);

  // Module 5.1 — Tenant & Resident Portal
  app.use('/api/v1/portal', tenantPortalGuard, portalRouter);
  app.use('/api/v1/admin/portal/quick-actions', MODULE_GUARDS.adminPortalQuickActions, adminQuickActionsRouter);
  app.use('/api/v1/admin/portal/analytics', MODULE_GUARDS.adminPortalAnalytics, adminPortalAnalyticsRouter);
  app.use('/api/v1/admin/portal/payment-proofs', MODULE_GUARDS.adminPortalPaymentProofs, adminPortalPaymentProofsRouter);
  app.use('/api/v1/admin/backups', backupRouter);
  dataBackupService.initScheduler();
  app.use('/api/v1/admin/data-maintenance', dataMaintenanceRouter);
  app.use('/api/v1/admin/access-cards', MODULE_GUARDS.adminAccessCards, adminAccessCardsRouter);
  app.use('/api/v1/admin/portal/branding', MODULE_GUARDS.adminPortalBranding, adminPortalBrandingRouter);

  // Module 5.2 — Visitor Management (mount /blacklist before /visitors to avoid route shadowing)
  app.use('/api/v1/visitors/blacklist', MODULE_GUARDS.visitorBlacklist, blacklistRouter);
  app.use('/api/v1/visitors', visitorsRouter);
  app.use('/api/v1/portal/visitors', tenantPortalGuard, portalVisitorsRouter);

  // Module 5.3 — Facility Booking
  app.use('/api/v1/facilities', facilitiesRouter);
  app.use('/api/v1/facility-booking-rules', MODULE_GUARDS.adminFacilityBookings, bookingRulesRouter);
  app.use('/api/v1/portal/bookings', tenantPortalGuard, portalBookingsRouter);
  app.use('/api/v1/admin/facility-bookings', MODULE_GUARDS.adminFacilityBookings, adminFacilityBookingsRouter);

  // Module 5.4 — Community Management
  app.use('/api/v1/portal/community', tenantPortalGuard, portalCommunityRouter);
  app.use('/api/v1/admin/community', MODULE_GUARDS.adminCommunity, adminCommunityRouter);

  // Module 6.1 — Shopping Mall
  app.use('/api/v1/mall', requireFeature('mallModuleEnabled'), MODULE_GUARDS.mall, mallRouter);
  app.use('/api/v1/condo', requireFeature('condoModuleEnabled'), MODULE_GUARDS.condo, condoRouter);
  app.use('/api/v1/bi', MODULE_GUARDS.bi, biRouter);

  // Module 6.3 — Enterprise Integrations
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/developer/cron-jobs', MODULE_GUARDS.cronJobs, cronJobsRouter);
  app.use('/api/v1/developer', developerRouter);
  app.use('/api/v1/bms', MODULE_GUARDS.bms, bmsRouter);

  // Error handler (must be last)
  app.use(errorHandler);

  // Start Socket.IO
  initSocketIO(httpServer, config.frontendUrl);

  // Start HTTP server FIRST so health checks and upstream proxies never hit 504 Gateway Timeout,
  // then connect DB, seed reference data, and start background workers asynchronously.
  httpServer.listen(config.port, () => {
    logger.info(`🚀 PMS API running on http://localhost:${config.port}`);
    logger.info(`   Environment: ${config.env}`);
    logger.info(`   Frontend URL: ${config.frontendUrl}`);

    setImmediate(async () => {
      try {
        await connectDatabase();
        const { ensurePropertySetupScope } = await import('./common/propertySetupScope');
        const { syncUnitPhotoBlobsOnStartup } = await import('./common/unitPhotoStore');
        await Promise.all([ensurePropertySetupScope(), syncUnitPhotoBlobsOnStartup()]);
        const { permissionsService } = await import('./modules/users/services/permissions.service');
        await permissionsService.ensureFinanceSetupPermissions();

        // Seed reference data in parallel
        const [
          { seedBillingNotificationTemplates },
          { seedPhase2NotificationTemplates },
        ] = await Promise.all([
          import('./modules/billing/billingNotifications.service'),
          import('./modules/notifications/phase2Templates.seed'),
        ]);

        await Promise.allSettled([
          dashboardService.seedWidgetDefinitions(),
          seedPropertyTypes(),
          seedUnitTypes(),
          maintenanceCategoriesService.seedDefaults().catch(() => {
            logger.warn('Maintenance tables not ready — skipping seed');
          }),
          seedBillingNotificationTemplates(),
          seedPhase2NotificationTemplates(),
        ]);

        // Start lightweight in-memory background workers (no DB log overhead)
        startSlaEscalationJob();
        startWorkflowDelayResumeJob();
        try { startSlaMonitorJob(); } catch (e) { logger.warn('Maintenance SLA monitor skipped — tables not ready'); }
        try { startTicketLifecycleJobs(); } catch (e) { logger.warn('Ticket lifecycle crons skipped — tables not ready'); }
        try { startHousekeepingTaskCron(); } catch (e) { logger.warn('Housekeeping task cron skipped — tables not ready'); }
        try { startFootfallSyncJob(); } catch (e) { logger.warn('Footfall sync cron skipped — tables not ready'); }
        try { startSmartMeterPollingJob(); } catch (e) { logger.warn('Smart meter polling cron skipped — tables not ready'); }
        try { startMeterOfflineCheckJob(); } catch (e) { logger.warn('Meter offline check cron skipped — tables not ready'); }
        try { startWebhookRetryJob(); } catch (e) { logger.warn('Webhook retry cron skipped'); }
        try { startPermissionOverrideExpiryJob(); } catch (e) { logger.warn('Permission override expiry cron skipped'); }
        try { startNotificationQueueJob(); } catch (e) { logger.warn('Notification queue processor skipped'); }
        try { startScheduledNotificationJob(); } catch (e) { logger.warn('Scheduled notification processor skipped'); }
        try { startViewingReminderJob(); } catch (e) { logger.warn('Viewing reminder cron skipped'); }

        await cronManager.init();
      } catch (e: unknown) {
        logger.error('Failed during background startup initialization:', e);
      }
    });
  });

  // Graceful shutdown (idempotent with 10s safety force-exit timeout)
  let isShuttingDown = false;
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info(`Received ${signal} — shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out after 10s — forcing exit');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      cronManager.stopAll();
      stopAllRegisteredCrons();
      stopNotificationQueueJob();

      await new Promise<void>((resolve) => {
        httpServer.close((err) => {
          if (err) logger.warn(`HTTP server close warning: ${err.message}`);
          resolve();
        });
      });

      await Promise.allSettled([
        closeSocketIO(),
        closePdfBrowser(),
      ]);

      await Promise.allSettled([
        disconnectDatabase(),
        disconnectRedis(),
      ]);

      logger.info('Graceful shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error('Error during graceful shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled Promise Rejection:', reason);
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught Exception:', err);
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((err) => {
  logger.error('Failed to start server:', err);
  process.exit(1);
});
