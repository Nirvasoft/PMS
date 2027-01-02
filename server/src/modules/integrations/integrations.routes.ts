import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import {
  isSuperAdminRequest,
  requireInteractiveUser,
  requirePermission,
  requireStaffSession,
  requireSuperAdmin,
} from '../auth/guards/roleGuard';
import { integrationsService, INTEGRATION_TYPES, WEBHOOK_EVENTS, API_KEY_SCOPES } from './integrations.service';

const getCompanyId = (req: any): string => req.user?.companyId;
const getUserId = (req: any): string => req.user?.sub || req.user?.id || req.user?.userId;

// ═══════════════════════════════════════
// INTEGRATIONS ROUTES
// ═══════════════════════════════════════
export const integrationsRouter = Router();

// Registry / metadata (staff only)
integrationsRouter.get('/types', requireStaffSession(), asyncHandler(async (_req, res) => {
  res.json({ success: true, data: INTEGRATION_TYPES });
}));

// Read list (staff may inspect active integration status e.g. V6 ERP badge; credentials stripped for non-Super-Admin)
integrationsRouter.get('/', requireStaffSession(), asyncHandler(async (req, res) => {
  const propertyId = (req.query.propertyId as string) || undefined;
  const data = await integrationsService.list(getCompanyId(req), propertyId);
  if (isSuperAdminRequest(req)) {
    res.json({ success: true, data });
    return;
  }
  const sanitized = Array.isArray(data)
    ? data.map((item: any) => {
        const { credentials: _credentials, ...rest } = item || {};
        return rest;
      })
    : data;
  res.json({ success: true, data: sanitized });
}));

// Integration configuration mutations & admin diagnostics — Super Admin only
integrationsRouter.post('/', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.create(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

integrationsRouter.put('/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.update(String(req.params.id), getCompanyId(req), req.body, getUserId(req));
  res.json({ success: true, data });
}));

integrationsRouter.delete('/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  await integrationsService.delete(String(req.params.id), getCompanyId(req));
  res.json({ success: true, message: 'Integration deleted' });
}));

// Test & Sync — Super Admin only
integrationsRouter.post('/:id/test', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.testConnection(
    String(req.params.id),
    getCompanyId(req),
    req.body?.propertyId,
    getUserId(req),
  );
  res.json({ success: true, data });
}));

integrationsRouter.post('/:id/sync', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.triggerSync(String(req.params.id), getCompanyId(req), getUserId(req), req.body);
  res.json({ success: true, data });
}));

integrationsRouter.get('/:id/sync-logs', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const result = await integrationsService.getSyncLogs(
    String(req.params.id), getCompanyId(req),
    Math.max(1, Number(req.query.page) || 1), Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
  );
  res.json({ success: true, ...result });
}));

integrationsRouter.get('/entity-map', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.getEntityMaps(
    getCompanyId(req),
    req.query.integrationId as string,
    req.query.entityType as string
  );
  res.json({ success: true, data });
}));

integrationsRouter.delete('/entity-map/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  await integrationsService.deleteEntityMap(String(req.params.id), getCompanyId(req));
  res.json({ success: true, message: 'Entity mapping deleted' });
}));

// ═══════════════════════════════════════
// DEVELOPER ROUTES (Webhooks + API Keys — Super Admin only; V6 ERP Push — scoped staff)
// ═══════════════════════════════════════
export const developerRouter = Router();

// Metadata — Super Admin only
developerRouter.get('/webhook-events', requireSuperAdmin(), asyncHandler(async (_req, res) => {
  res.json({ success: true, data: WEBHOOK_EVENTS });
}));

developerRouter.get('/api-key-scopes', requireSuperAdmin(), asyncHandler(async (_req, res) => {
  res.json({ success: true, data: API_KEY_SCOPES });
}));

// ── Webhooks (Super Admin only) ──

developerRouter.get('/webhooks', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.listWebhooks(getCompanyId(req));
  res.json({ success: true, data });
}));

developerRouter.post('/webhooks', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.createWebhook(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

developerRouter.put('/webhooks/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.updateWebhook(String(req.params.id), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

developerRouter.delete('/webhooks/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  await integrationsService.deleteWebhook(String(req.params.id), getCompanyId(req));
  res.json({ success: true, message: 'Webhook deleted' });
}));

developerRouter.post('/webhooks/:id/test', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.testWebhook(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

developerRouter.get('/webhooks/:id/deliveries', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const result = await integrationsService.getDeliveries(
    String(req.params.id), getCompanyId(req),
    Math.max(1, Number(req.query.page) || 1), Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
  );
  res.json({ success: true, ...result });
}));

developerRouter.post('/webhooks/deliveries/:id/retry', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.retryDelivery(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

// ── API Keys (Super Admin only) ──

developerRouter.get('/api-keys', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.listApiKeys(getCompanyId(req));
  res.json({ success: true, data });
}));

developerRouter.post('/api-keys', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.createApiKey(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

developerRouter.delete('/api-keys/:id', requireSuperAdmin(), asyncHandler(async (req, res) => {
  await integrationsService.deleteApiKey(String(req.params.id), getCompanyId(req));
  res.json({ success: true, message: 'API key deleted' });
}));

developerRouter.post('/api-keys/:id/revoke', requireSuperAdmin(), asyncHandler(async (req, res) => {
  const data = await integrationsService.revokeApiKey(String(req.params.id), getCompanyId(req));
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════
// V6 ERP PUSH ROUTES (Interactive accounting/tenant staff or Super Admin)
// ═══════════════════════════════════════

/**
 * POST /api/v1/developer/v6erp/push-invoices
 *
 * Pushes "issued" invoices from PMS to V6 ERP.
 * Body (optional): { invoiceIds?: string[]; propertyId?: string }  — omit invoiceIds to send ALL issued invoices for the active property.
 *
 * The integration config must have:
 *   config.baseUrl         e.g.  "https://erp.mitcloud.com"
 *   config.domain          e.g.  "demo" (optional, default: "demo")
 */
developerRouter.post(
  '/v6erp/push-invoices',
  requireInteractiveUser(),
  requirePermission('billing-invoices.write', 'billing-invoices.read', 'developer-integrations.write'),
  asyncHandler(async (req, res) => {
    const { invoiceIds, propertyId } = (req.body || {}) as { invoiceIds?: string[]; propertyId?: string };
    const data = await integrationsService.pushInvoicesToV6Erp(getCompanyId(req), invoiceIds, false, propertyId);
    res.json({ success: true, data });
  }),
);

developerRouter.post(
  '/v6erp/push-receipts',
  requireInteractiveUser(),
  requirePermission('ar-receipts.write', 'ar-receipts.read', 'developer-integrations.write'),
  asyncHandler(async (req, res) => {
    const { receiptIds, propertyId } = (req.body || {}) as { receiptIds?: string[]; propertyId?: string };
    const data = await integrationsService.pushReceiptsToV6Erp(
      getCompanyId(req),
      receiptIds,
      false,
      propertyId,
    );
    res.json({ success: true, data });
  }),
);

developerRouter.post(
  '/v6erp/push-customer',
  requireInteractiveUser(),
  requirePermission('tenants.write', 'tenants.read', 'developer-integrations.write'),
  asyncHandler(async (req, res) => {
    const { tenantId, propertyId } = (req.body || {}) as { tenantId: string; propertyId?: string };
    const data = await integrationsService.pushCustomerToV6Erp(
      getCompanyId(req),
      tenantId,
      propertyId,
    );
    res.json({ success: true, data });
  }),
);
