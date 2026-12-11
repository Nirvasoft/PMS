import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './common/config';
import { logger } from './common/logger';
import { prisma, connectDatabase, disconnectDatabase, getActiveDatabaseOrgIds, runWithDatabase } from './common/database';
import { disconnectRedis } from './common/redis';
import { authMiddleware, databaseContextMiddleware, requestContextMiddleware, errorHandler, tenantContextMiddleware } from './middleware';
import { apiKeyAuth } from './middleware/apiKeyAuth';
import { initSocketIO } from './common/socket';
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
import { startWebhookRetryJob } from './common/webhookRetry';
import { startPermissionOverrideExpiryJob } from './modules/users/cron/permissionOverrideExpiry.job';
import { startNotificationQueueJob, stopNotificationQueueJob } from './modules/notifications/cron/notificationQueue.job';
import { startScheduledNotificationJob } from './modules/notifications/cron/scheduledNotification.job';
import { startViewingReminderJob } from './modules/crm/cron/viewingReminder.job';
import { securityRoutes } from './modules/security/security.routes';
import { portalRouter, adminQuickActionsRouter, adminPortalAnalyticsRouter, adminAccessCardsRouter, adminPortalBrandingRouter } from './modules/portal/portal.routes';
import { visitorsRouter, portalVisitorsRouter, blacklistRouter } from './modules/visitors/visitors.routes';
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

async function bootstrap() {
  const app = express();
  const httpServer = http.createServer(app);
  // Prevent 502/503 upstream connection resets behind DigitalOcean / Cloudflare proxies
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 300_000;

  // Global middleware
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  app.use(cors({
    origin: config.frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Property-Id', 'X-Device-Fingerprint', 'X-PMS-Domain'],
  }));
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use(requestContextMiddleware);

  // Serve static files BEFORE auth middleware (public access) with browser caching & nosniff security header
  const staticCacheOpts = {
    maxAge: '7d',
    etag: true,
    lastModified: true,
    setHeaders: (res: express.Response) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  };
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads'), staticCacheOpts));
  app.use('/api/v1/uploads', express.static(path.join(process.cwd(), 'uploads'), staticCacheOpts));
  app.use('/seed-photos', express.static(path.join(process.cwd(), 'public/seed-photos'), staticCacheOpts));
  app.use('/api/v1/seed-photos', express.static(path.join(process.cwd(), 'public/seed-photos'), staticCacheOpts));
  app.use('/storage', express.static(path.join(process.cwd(), 'storage'), staticCacheOpts));
  app.use('/api/v1/storage', express.static(path.join(process.cwd(), 'storage'), staticCacheOpts));
  app.get(
    ['/uploads/units/:propertyId/:unitId/:filename', '/api/v1/uploads/units/:propertyId/:unitId/:filename'],
    async (req, res) => {
      try {
        const propertyId = String(req.params.propertyId || '');
        const unitId = String(req.params.unitId || '');
        const filename = path.basename(String(req.params.filename || ''));
        if (!propertyId || !unitId || !filename) {
          res.status(404).end();
          return;
        }
        const { getUnitPhotoBlob } = await import('./common/unitPhotoStore');
        const blob = await getUnitPhotoBlob(unitId, filename);
        if (!blob) {
          res.status(404).end();
          return;
        }
        const fs = await import('fs/promises');
        const uploadDir = path.join(process.cwd(), 'uploads', 'units', propertyId, unitId);
        fs.mkdir(uploadDir, { recursive: true })
          .then(() => fs.writeFile(path.join(uploadDir, filename), blob.buffer))
          .catch(() => {});
        res.setHeader('Content-Type', blob.mimeType);
        res.setHeader('Cache-Control', 'public, max-age=604800');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(blob.buffer);
      } catch {
        res.status(404).end();
      }
    },
  );
  app.put(
    ['/uploads/units/:propertyId/:unitId/:filename', '/api/v1/uploads/units/:propertyId/:unitId/:filename'],
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '10mb' }),
    async (req, res) => {
      try {
        const propertyId = String(req.params.propertyId || '');
        const unitId = String(req.params.unitId || '');
        const filename = path.basename(String(req.params.filename || ''));
        const body = req.body;
        if (
          !propertyId ||
          !unitId ||
          !filename ||
          !/^floor-plan\.(jpe?g|png|webp|gif|svg|avif)$/i.test(filename) ||
          !Buffer.isBuffer(body) ||
          body.length === 0
        ) {
          res.status(400).end();
          return;
        }
        const { getUnitPhotoBlob, saveUnitPhotoBlob } = await import('./common/unitPhotoStore');
        const existing = await getUnitPhotoBlob(unitId, filename);
        if (!existing) {
          const contentType = String(req.headers['content-type'] || '');
          await saveUnitPhotoBlob(propertyId, unitId, filename, contentType, body);
        }
        const fs = await import('fs/promises');
        const uploadDir = path.join(process.cwd(), 'uploads', 'units', propertyId, unitId);
        await fs.mkdir(uploadDir, { recursive: true });
        await fs.writeFile(path.join(uploadDir, filename), existing ? existing.buffer : body);
        res.status(200).json({ ok: true });
      } catch {
        res.status(500).end();
      }
    },
  );
  app.use(['/uploads', '/api/v1/uploads', '/seed-photos', '/api/v1/seed-photos'], (_req, res) => {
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
  app.use('/api/v1/webhooks', stripeWebhookRouter);  // Stripe webhook — uses signature, not JWT

  app.use(databaseContextMiddleware);
  app.use(authMiddleware);
  app.use(apiKeyAuth()); // Validate pms_sk_* API keys (after JWT passthrough)
  app.use(tenantContextMiddleware);

  // Routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/ai', aiRouter);
  app.use('/api/v1/search', searchRouter);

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
  app.use('/api/v1/sequences', sequenceRouter);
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
  app.use('/api/v1/tenants', tenantsRouter);
  app.use('/api/v1/kyc-requirements', kycRequirementsRouter);

  // Module 2.4 — Lease Management (Phase 2)
  app.use('/api/v1/leases', requireFeature('leasingEnabled'), leasesRouter);
  app.use('/api/v1/lease-templates', requireFeature('leasingEnabled'), leaseTemplatesRouter);
  app.use('/api/v1/lease-clauses', requireFeature('leasingEnabled'), leaseClausesRouter);

  // Module 1.4 — Workflow Engine
  app.use('/api/v1/workflow-definitions', requireFeature('workflowEnabled'), workflowDefinitionsRouter);
  app.use('/api/v1/workflow-instances', requireFeature('workflowEnabled'), workflowInstancesRouter);
  app.use('/api/v1/workflow-tasks', requireFeature('workflowEnabled'), workflowTasksRouter);

  // Module 1.5 — Notification Center
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/notification-templates', templatesRouter);

  // Module 1.6 — Document Management
  app.use('/api/v1/documents', requireFeature('documentVaultEnabled'), documentsRouter);
  app.use('/api/v1/document-folders', requireFeature('documentVaultEnabled'), documentFoldersRouter);

  // Module 1.7 — Dashboard & Analytics
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/reports', reportsRouter);

  // Module 2.5 — CRM & Leasing
  app.use('/api/v1/leads', requireFeature('crmEnabled'), leadsRouter);
  app.use('/api/v1/marketing-campaigns', requireFeature('crmEnabled'), campaignsRouter);
  app.use('/api/v1/crm/google-calendar', requireFeature('crmEnabled'), calendarRouter);

  // Module 2.6 — Parking Management
  app.use('/api/v1/properties/:propertyId/parking/types', requireFeature('parkingEnabled'), parkingTypesRouter);
  app.use('/api/v1/properties/:propertyId/parking/zones', requireFeature('parkingEnabled'), parkingZonesRouter);
  app.use('/api/v1/properties/:propertyId/parking/slots', requireFeature('parkingEnabled'), parkingSlotsRouter);
  app.use('/api/v1/parking/zones', requireFeature('parkingEnabled'), parkingZonesAllRouter);
  app.use('/api/v1/parking/slots', requireFeature('parkingEnabled'), parkingSlotsAllRouter);
  app.use('/api/v1/parking/allocations', requireFeature('parkingEnabled'), parkingAllocationsRouter);
  app.use('/api/v1/parking/vehicles', requireFeature('parkingEnabled'), parkingVehiclesRouter);
  app.use('/api/v1/tenants/:tenantId/vehicles', requireFeature('parkingEnabled'), tenantVehiclesRouter);
  app.use('/api/v1/parking/visitor-passes', requireFeature('parkingEnabled'), visitorPassesRouter);
  app.use('/api/v1/properties/:propertyId/parking/rfid/events', requireFeature('parkingEnabled'), parkingRfidRouter);

  // Module 3.1 — Billing Engine
  app.use('/api/v1/billing/charge-categories', chargeCategoriesRouter);
  app.use('/api/v1/billing/charge-types', chargeTypesRouter);
  app.use('/api/v1/billing/meter-setup', meterSetupRouter);
  app.use('/api/v1/billing/currency-rates', currencyRatesRouter);
  app.use('/api/v1/billing/schedules', billingSchedulesRouter);
  app.use('/api/v1/invoices', invoicesRouter);
  app.use('/api/v1/billing/run', billingRunRouter);
  app.use('/api/v1/billing/penalty-configs', penaltyConfigsRouter);
  app.use('/api/v1/billing/tax-configs', taxConfigsRouter);

  // Module 3.2 — Accounts Receivable
  app.use('/api/v1/receipts', receiptsRouter);
  app.use('/api/v1/ar', arReportsRouter);
  app.use('/api/v1/refunds', refundsRouter);
  app.use('/api/v1/tenants', tenantCreditsRouter);
  app.use('/api/v1/credits', creditsRouter);
  app.use('/api/v1/tenants', tenantStatementRouter);

  // Module 3.3 — Accounts Payable
  app.use('/api/v1/ap/invoices', apInvoicesRouter);
  app.use('/api/v1/ap/payment-vouchers', paymentVouchersRouter);
  app.use('/api/v1/expenses', apExpensesRouter);
  app.use('/api/v1/ap', apReportsRouter);

  // Module 3.4 — General Ledger
  app.use('/api/v1/gl', glRouter);

  // Module 3.5 — Budgets & Assets
  app.use('/api/v1/budgets', budgetsRouter);
  app.use('/api/v1/assets', assetsRouter);

  // Module 3.6 — Banking & Reconciliation
  app.use('/api/v1/banking', bankingRouter);

  // Module 4.1 — Maintenance Management
  app.use('/api/v1/maintenance/tickets', requireFeature('maintenanceEnabled'), maintenanceTicketsRouter);
  app.use('/api/v1/maintenance/work-orders', requireFeature('maintenanceEnabled'), maintenanceWorkOrdersRouter);
  app.use('/api/v1/maintenance/technicians', requireFeature('maintenanceEnabled'), maintenanceTechniciansRouter);
  app.use('/api/v1/maintenance/categories', requireFeature('maintenanceEnabled'), maintenanceCategoriesRouter);
  app.use('/api/v1/maintenance/stats', requireFeature('maintenanceEnabled'), maintenanceStatsRouter);
  app.use('/api/v1/maintenance/sla-configs', requireFeature('maintenanceEnabled'), maintenanceSlaConfigsRouter);
  app.use('/api/v1/maintenance/sla-report', requireFeature('maintenanceEnabled'), maintenanceSlaReportRouter);

  // Module 4.2 — Preventive Maintenance
  app.use('/api/v1/pm/schedules', requireFeature('maintenanceEnabled'), pmSchedulesRouter);
  app.use('/api/v1/pm/work-orders', requireFeature('maintenanceEnabled'), pmWorkOrdersRouter);
  app.use('/api/v1/pm/upcoming', requireFeature('maintenanceEnabled'), pmUpcomingRouter);

  // Module 4.3 — Facility Management
  app.use('/api/v1/facility/assets', requireFeature('maintenanceEnabled'), facilityAssetsRouter);
  app.use('/api/v1/facility/cam-costs', requireFeature('maintenanceEnabled'), facilityCamRouter);
  app.use('/api/v1/facility/stats', requireFeature('maintenanceEnabled'), facilityStatsRouter);
  app.use('/api/v1/facility/utility-systems', requireFeature('maintenanceEnabled'), facilityUtilityRouter);

  // Module 4.4 — Inventory & Store Management
  const inv = inventoryRoutes(prisma);
  app.use('/api/v1/inventory/stores', requireFeature('maintenanceEnabled'), inv.storesRouter);
  app.use('/api/v1/inventory/items', requireFeature('maintenanceEnabled'), inv.itemsRouter);
  app.use('/api/v1/inventory/stock-levels', requireFeature('maintenanceEnabled'), inv.stockRouter);
  app.use('/api/v1/inventory/movements', requireFeature('maintenanceEnabled'), inv.movementsRouter);
  app.use('/api/v1/inventory/stats', requireFeature('maintenanceEnabled'), inv.statsRouter);
  app.use('/api/v1/inventory/purchase-requisitions', requireFeature('maintenanceEnabled'), inv.prRouter);

  // Module 4.5 — Housekeeping Management
  const hk = housekeepingRoutes(prisma);
  app.use('/api/v1/housekeeping/zones', requireFeature('maintenanceEnabled'), hk.zonesRouter);
  app.use('/api/v1/housekeeping/schedules', requireFeature('maintenanceEnabled'), hk.schedulesRouter);
  app.use('/api/v1/housekeeping/tasks', requireFeature('maintenanceEnabled'), hk.tasksRouter);
  app.use('/api/v1/housekeeping/inspections', requireFeature('maintenanceEnabled'), hk.inspectionsRouter);
  app.use('/api/v1/housekeeping/stats', requireFeature('maintenanceEnabled'), hk.statsRouter);

  // Module 4.6 — Security Management
  const sec = securityRoutes(prisma);
  app.use('/api/v1/security/incidents', requireFeature('maintenanceEnabled'), sec.incidentsRouter);
  app.use('/api/v1/security/patrol/checkpoints', requireFeature('maintenanceEnabled'), sec.checkpointsRouter);
  app.use('/api/v1/security/patrol/schedules', requireFeature('maintenanceEnabled'), sec.patrolSchedulesRouter);
  app.use('/api/v1/security/patrol/logs', requireFeature('maintenanceEnabled'), sec.patrolLogsRouter);
  app.use('/api/v1/security/patrol/scan', requireFeature('maintenanceEnabled'), sec.scanRouter);
  app.use('/api/v1/security/stats', requireFeature('maintenanceEnabled'), sec.statsRouter);
  app.use('/api/v1/security/access-events', requireFeature('maintenanceEnabled'), sec.accessEventsRouter);

  // Module 5.1 — Tenant & Resident Portal
  app.use('/api/v1/portal', tenantPortalGuard, portalRouter);
  app.use('/api/v1/admin/portal/quick-actions', adminQuickActionsRouter);
  app.use('/api/v1/admin/portal/analytics', adminPortalAnalyticsRouter);
  app.use('/api/v1/admin/access-cards', adminAccessCardsRouter);
  app.use('/api/v1/admin/portal/branding', adminPortalBrandingRouter);

  // Module 5.2 — Visitor Management
  app.use('/api/v1/visitors', visitorsRouter);
  app.use('/api/v1/visitors/blacklist', blacklistRouter);
  app.use('/api/v1/portal/visitors', tenantPortalGuard, portalVisitorsRouter);

  // Module 5.3 — Facility Booking
  app.use('/api/v1/facilities', facilitiesRouter);
  app.use('/api/v1/facility-booking-rules', bookingRulesRouter);
  app.use('/api/v1/portal/bookings', tenantPortalGuard, portalBookingsRouter);
  app.use('/api/v1/admin/facility-bookings', adminFacilityBookingsRouter);

  // Module 5.4 — Community Management
  app.use('/api/v1/portal/community', tenantPortalGuard, portalCommunityRouter);
  app.use('/api/v1/admin/community', adminCommunityRouter);

  // Module 6.1 — Shopping Mall
  app.use('/api/v1/mall', requireFeature('mallModuleEnabled'), mallRouter);
  app.use('/api/v1/condo', requireFeature('condoModuleEnabled'), condoRouter);
  app.use('/api/v1/bi', authMiddleware, biRouter);

  // Module 6.3 — Enterprise Integrations
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/developer/cron-jobs', cronJobsRouter);
  app.use('/api/v1/developer', developerRouter);
  app.use('/api/v1/bms', bmsRouter);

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
        if (process.env.PMS_SKIP_STARTUP_BOOTSTRAP !== '1') {
          const { ensureTenantDatabasesReady } = await import('./common/bootstrapDatabases');
          await ensureTenantDatabasesReady({ pushExisting: false });
        }
        await connectDatabase();
        const { ensurePropertySetupScope } = await import('./common/propertySetupScope');
        const { syncUnitPhotoBlobsOnStartup } = await import('./common/unitPhotoStore');
        const { permissionsService } = await import('./modules/users/services/permissions.service');
        const [
          { seedBillingNotificationTemplates },
          { seedPhase2NotificationTemplates },
        ] = await Promise.all([
          import('./modules/billing/billingNotifications.service'),
          import('./modules/notifications/phase2Templates.seed'),
        ]);

        // Seed reference data & schema helpers independently in every configured database
        for (const orgId of getActiveDatabaseOrgIds()) {
          await runWithDatabase(orgId, async () => {
            try {
              await Promise.all([ensurePropertySetupScope(), syncUnitPhotoBlobsOnStartup()]);
              await permissionsService.ensureFinanceSetupPermissions();
              await Promise.allSettled([
                dashboardService.seedWidgetDefinitions(),
                seedPropertyTypes(),
                seedUnitTypes(),
                maintenanceCategoriesService.seedDefaults().catch(() => {
                  logger.warn(`Maintenance tables not ready [${orgId ?? 'default'}] — skipping seed`);
                }),
                seedBillingNotificationTemplates(),
                seedPhase2NotificationTemplates(),
              ]);
            } catch (seedErr: any) {
              logger.warn(`Startup seed skipped for orgId=${orgId ?? 'default'}: ${seedErr?.message || seedErr}`);
            }
          });
        }

        // Start lightweight in-memory background workers (no DB log overhead)
        startSlaEscalationJob();
        startWorkflowDelayResumeJob();
        try { startSlaMonitorJob(); } catch (e) { logger.warn('Maintenance SLA monitor skipped — tables not ready'); }
        try { startTicketLifecycleJobs(); } catch (e) { logger.warn('Ticket lifecycle crons skipped — tables not ready'); }
        try { startHousekeepingTaskCron(); } catch (e) { logger.warn('Housekeeping task cron skipped — tables not ready'); }
        try { startFootfallSyncJob(); } catch (e) { logger.warn('Footfall sync cron skipped — tables not ready'); }
        try { startSmartMeterPollingJob(); } catch (e) { logger.warn('Smart meter polling cron skipped — tables not ready'); }
        try { startWebhookRetryJob(); } catch (e) { logger.warn('Webhook retry cron skipped'); }
        try { startPermissionOverrideExpiryJob(); } catch (e) { logger.warn('Permission override expiry cron skipped'); }
        try { startNotificationQueueJob(); } catch (e) { logger.warn('Notification queue processor skipped'); }
        try { startScheduledNotificationJob(); } catch (e) { logger.warn('Scheduled notification processor skipped'); }
        try { startViewingReminderJob(); } catch (e) { logger.warn('Viewing reminder cron skipped'); }

        await cronManager.init();
      } catch (e: any) {
        logger.error('Failed during background startup initialization:', e);
      }
    });
  });

  // Graceful shutdown
  const shutdown = async () => {
    logger.info('Shutting down...');
    stopNotificationQueueJob();
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  logger.error('Failed to start server:', err);
  process.exit(1);
});
