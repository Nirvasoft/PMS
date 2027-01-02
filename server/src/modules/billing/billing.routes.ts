import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { validateRequest } from '../../middleware/validateRequest';
import { requirePermission } from '../auth/guards/roleGuard';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { chargeCategoriesService } from './chargeCategories.service';
import { chargeTypesService } from './chargeTypes.service';
import { currencyRatesService } from './currencyRates.service';
import { meterSetupService } from './meterSetup.service';
import { billingSchedulesService } from './billingSchedules.service';
import { invoicesService } from './invoices.service';
import { penaltyService } from './penalty.service';
import { taxService } from './tax.service';
import { invoicePdfService } from './pdf.service';
import { notificationService } from '../notifications/services/notification.service';
import {
  createChargeCategorySchema, updateChargeCategorySchema,
  createChargeTypeSchema, updateChargeTypeSchema,
  createCurrencyRateSchema, updateCurrencyRateSchema,
  createBillingScheduleSchema, updateBillingScheduleSchema, confirmBillingSchedulesSchema,
  createInvoiceSchema, updateInvoiceSchema, bulkIssueInvoicesSchema, voidInvoiceSchema, createCreditNoteSchema,
  createPenaltyConfigSchema, createTaxConfigSchema,
  createMeterSetupSchema, updateMeterSetupSchema,
} from './billing.schema';

const p = (req: Request, key: string) => req.params[key] as string;

// ════════════════════════════════════════════════
// CHARGE CATEGORIES — /api/v1/billing/charge-categories
// ════════════════════════════════════════════════
export const chargeCategoriesRouter = Router();

chargeCategoriesRouter.get('/', requirePermission('charge-category.read'), asyncHandler(async (req, res) => {
  const data = await chargeCategoriesService.findAll(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
  });
  res.json({ success: true, data });
}));

chargeCategoriesRouter.post('/', requirePermission('charge-category.create'), validateRequest(createChargeCategorySchema), asyncHandler(async (req, res) => {
  const data = await chargeCategoriesService.create(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

chargeCategoriesRouter.put('/:id', requirePermission('charge-category.update'), validateRequest(updateChargeCategorySchema), asyncHandler(async (req, res) => {
  const data = await chargeCategoriesService.update(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

chargeCategoriesRouter.delete('/:id', requirePermission('charge-category.delete'), asyncHandler(async (req, res) => {
  await chargeCategoriesService.delete(p(req, 'id'), req.user!.companyId);
  res.json({ success: true });
}));

// ════════════════════════════════════════════════
// CHARGE TYPES — /api/v1/billing/charge-types
// ════════════════════════════════════════════════
export const chargeTypesRouter = Router();

chargeTypesRouter.get('/', asyncHandler(async (req, res) => {
  const rawFloor = req.query.floorNumber as string | undefined;
  const parsedFloor = rawFloor !== undefined && rawFloor.trim() !== '' ? Number(rawFloor) : undefined;
  const floorNumber = parsedFloor !== undefined && Number.isInteger(parsedFloor) ? parsedFloor : undefined;
  const data = await chargeTypesService.findAll(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
    floorNumber,
  });
  res.json({ success: true, data });
}));

chargeTypesRouter.get('/report', asyncHandler(async (req, res) => {
  const rawFloor = req.query.floorNumber as string | undefined;
  const parsedFloor = rawFloor !== undefined && rawFloor.trim() !== '' ? Number(rawFloor) : undefined;
  const floorNumber = parsedFloor !== undefined && Number.isInteger(parsedFloor) ? parsedFloor : undefined;
  const data = await chargeTypesService.getReport(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
    floorNumber,
    category: req.query.category as string,
    chargeTypeId: req.query.chargeTypeId as string,
    taxStatus: req.query.taxStatus as string,
    status: req.query.status as string,
  });
  res.json({ success: true, data });
}));

chargeTypesRouter.post('/', validateRequest(createChargeTypeSchema), asyncHandler(async (req, res) => {
  const data = await chargeTypesService.create(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

chargeTypesRouter.put('/:id', validateRequest(updateChargeTypeSchema), asyncHandler(async (req, res) => {
  const data = await chargeTypesService.update(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// CURRENCY RATES — /api/v1/billing/currency-rates
// ════════════════════════════════════════════════
export const currencyRatesRouter = Router();

currencyRatesRouter.get('/', requirePermission('currency-rate.read'), asyncHandler(async (req, res) => {
  const data = await currencyRatesService.findAll(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
  });
  res.json({ success: true, data });
}));

currencyRatesRouter.get('/history', requirePermission('currency-rate.read'), asyncHandler(async (req, res) => {
  const data = await currencyRatesService.getHistory(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
    currencyRateId: req.query.currencyRateId as string,
    currency: req.query.currency as string,
  });
  res.json({ success: true, data });
}));

currencyRatesRouter.post('/', requirePermission('currency-rate.create'), validateRequest(createCurrencyRateSchema), asyncHandler(async (req, res) => {
  const data = await currencyRatesService.create(req.user!.companyId, req.body, req.user!.sub);
  res.status(201).json({ success: true, data });
}));

currencyRatesRouter.put('/:id', requirePermission('currency-rate.update'), validateRequest(updateCurrencyRateSchema), asyncHandler(async (req, res) => {
  const data = await currencyRatesService.update(p(req, 'id'), req.user!.companyId, req.body, req.user!.sub);
  res.json({ success: true, data });
}));

currencyRatesRouter.delete('/:id', requirePermission('currency-rate.delete'), asyncHandler(async (req, res) => {
  await currencyRatesService.delete(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true });
}));

// ════════════════════════════════════════════════
// METER SETUP — /api/v1/billing/meter-setup
// ════════════════════════════════════════════════
export const meterSetupRouter = Router();

meterSetupRouter.get('/', requirePermission('meter.read'), asyncHandler(async (req, res) => {
  const data = await meterSetupService.findAll(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
  });
  res.json({ success: true, data });
}));

meterSetupRouter.post('/', requirePermission('meter.create'), validateRequest(createMeterSetupSchema), asyncHandler(async (req, res) => {
  const data = await meterSetupService.create(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

meterSetupRouter.put('/:id', requirePermission('meter.update'), validateRequest(updateMeterSetupSchema), asyncHandler(async (req, res) => {
  const data = await meterSetupService.update(p(req, 'id'), req.user!.companyId, req.body, req.user!.sub);
  res.json({ success: true, data });
}));

meterSetupRouter.delete('/:id', requirePermission('meter.delete'), asyncHandler(async (req, res) => {
  await meterSetupService.delete(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true });
}));

meterSetupRouter.get('/:id/history', requirePermission('meter.read'), asyncHandler(async (req, res) => {
  const data = await meterSetupService.getHistory(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));


// ════════════════════════════════════════════════
// BILLING SCHEDULES — /api/v1/billing/schedules
// ════════════════════════════════════════════════
export const billingSchedulesRouter = Router();

billingSchedulesRouter.get('/', asyncHandler(async (req, res) => {
  const rawFloor = req.query.floorNumber as string | undefined;
  const parsedFloor = rawFloor !== undefined && rawFloor.trim() !== '' ? Number(rawFloor) : undefined;
  const floorNumber = parsedFloor !== undefined && Number.isInteger(parsedFloor) ? parsedFloor : undefined;
  const rawOrder = req.query.sortOrder as string | undefined;
  const result = await billingSchedulesService.findAll(req.user!.companyId, {
    leaseId: req.query.leaseId as string,
    tenantId: req.query.tenantId as string,
    propertyId: req.query.propertyId as string,
    unitId: req.query.unitId as string,
    floorNumber,
    status: req.query.status as string,
    currency: req.query.currency as string,
    billingCycle: req.query.billingCycle as string,
    search: req.query.search as string,
    dueAsOf: req.query.dueAsOf as string,
    sortBy: req.query.sortBy as string,
    sortOrder: rawOrder === 'desc' ? 'desc' : (rawOrder === 'asc' ? 'asc' : undefined),
    page: parseInt(req.query.page as string) || 1,
    limit: Math.min(parseInt(req.query.limit as string) || 20, 100),
  });
  res.json({ success: true, ...result });
}));

/** GET /billing/schedules/review — due schedules grouped by charge category for pre-billing checks */
billingSchedulesRouter.get('/review', asyncHandler(async (req, res) => {
  const asOfRaw = (req.query.asOfDate as string) || new Date().toISOString().split('T')[0];
  const asOfDate = new Date(asOfRaw);
  if (Number.isNaN(asOfDate.getTime())) throw AppError.validation('asOfDate must be a valid date (YYYY-MM-DD)');
  const rawFloor = req.query.floorNumber as string | undefined;
  const parsedFloor = rawFloor !== undefined && rawFloor.trim() !== '' ? Number(rawFloor) : undefined;
  const floorNumber = parsedFloor !== undefined && Number.isInteger(parsedFloor) ? parsedFloor : undefined;
  const data = await billingSchedulesService.getReviewByCategory(req.user!.companyId, {
    asOfDate,
    propertyId: (req.query.propertyId as string) || undefined,
    currency: (req.query.currency as string) || undefined,
    floorNumber,
  });
  res.json({ success: true, data });
}));

/** GET /billing/schedules/pending-summary — counts of unconfirmed due schedules by charge category */
billingSchedulesRouter.get('/pending-summary', asyncHandler(async (req, res) => {
  const asOfRaw = (req.query.asOfDate as string) || new Date().toISOString().split('T')[0];
  const asOfDate = new Date(asOfRaw);
  if (Number.isNaN(asOfDate.getTime())) throw AppError.validation('asOfDate must be a valid date (YYYY-MM-DD)');
  const data = await billingSchedulesService.getPendingConfirmationSummary(req.user!.companyId, {
    asOfDate,
    propertyId: (req.query.propertyId as string) || undefined,
  });
  res.json({ success: true, data });
}));

/** POST /billing/schedules/confirm — confirm / unconfirm due schedules by category or ids */
billingSchedulesRouter.post('/confirm', validateRequest(confirmBillingSchedulesSchema), asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.setConfirmation(req.user!.companyId, {
    asOfDate: new Date(req.body.asOfDate),
    action: req.body.action ?? 'confirm',
    propertyId: req.body.propertyId || undefined,
    currency: req.body.currency || undefined,
    floorNumber: req.body.floorNumber !== undefined ? req.body.floorNumber : undefined,
    category: req.body.category || undefined,
    scheduleIds: req.body.scheduleIds,
    currentBillStartDate: req.body.currentBillStartDate ? new Date(req.body.currentBillStartDate) : undefined,
    currentBillEndDate: req.body.currentBillEndDate ? new Date(req.body.currentBillEndDate) : undefined,
  });
  res.json({ success: true, data });
}));

billingSchedulesRouter.post('/', validateRequest(createBillingScheduleSchema), asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.create(
    req.user!.companyId,
    { ...req.body, scheduleType: 'manual' },
    req.user!.sub,
  );
  res.status(201).json({ success: true, data });
}));

billingSchedulesRouter.put('/:id', validateRequest(updateBillingScheduleSchema), asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.update(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

billingSchedulesRouter.post('/:id/pause', asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.pause(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

billingSchedulesRouter.post('/:id/resume', asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.resume(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

billingSchedulesRouter.post('/:id/cancel', asyncHandler(async (req, res) => {
  const data = await billingSchedulesService.cancel(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// INVOICES — /api/v1/invoices
// ════════════════════════════════════════════════
export const invoicesRouter = Router();

const qStr = (val: unknown): string | undefined => {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null') return undefined;
  return trimmed;
};

invoicesRouter.get('/', asyncHandler(async (req, res) => {
  const rawOrder = qStr(req.query.sortOrder);
  const rawFloorNumber = qStr(req.query.floorNumber);
  const parsedFloorNumber = rawFloorNumber !== undefined ? Number(rawFloorNumber) : undefined;
  const floorNumber = parsedFloorNumber !== undefined && Number.isInteger(parsedFloorNumber) ? parsedFloorNumber : undefined;
  const result = await invoicesService.findAll(req.user!.companyId, {
    tenantId: qStr(req.query.tenantId),
    leaseId: qStr(req.query.leaseId),
    propertyId: qStr(req.query.propertyId),
    status: qStr(req.query.status),
    currency: qStr(req.query.currency),
    billType: qStr(req.query.billType),
    startInvoice: qStr(req.query.startInvoice),
    endInvoice: qStr(req.query.endInvoice),
    search: qStr(req.query.search),
    from: qStr(req.query.from),
    to: qStr(req.query.to),
    floor: qStr(req.query.floor),
    floorNumber,
    unitNumber: qStr(req.query.unitNumber),
    includeLines: req.query.includeLines !== 'false',
    includeTotals: req.query.includeTotals === 'true',
    sortBy: qStr(req.query.sortBy),
    sortOrder: rawOrder === 'desc' ? 'desc' : (rawOrder === 'asc' ? 'asc' : undefined),
    page: Math.max(1, parseInt(req.query.page as string, 10) || 1),
    limit: Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 2000),
    all: req.query.all === 'true',
  });
  res.json({ success: true, ...result });
}));

invoicesRouter.get('/report-filters', asyncHandler(async (req, res) => {
  const data = await invoicesService.getReportFilterOptions(
    req.user!.companyId,
    qStr(req.query.propertyId),
  );
  res.json({ success: true, data });
}));

invoicesRouter.get('/dashboard-summary', asyncHandler(async (req, res) => {
  const rawMonths = parseInt(req.query.months as string, 10);
  const months = [3, 6, 12].includes(rawMonths) ? rawMonths : 6;
  const data = await invoicesService.getDashboardSummary(
    req.user!.companyId,
    req.query.propertyId as string | undefined,
    months,
  );
  res.json({ success: true, data });
}));

invoicesRouter.get('/:id', asyncHandler(async (req, res) => {
  const data = await invoicesService.findById(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

invoicesRouter.post('/', validateRequest(createInvoiceSchema), asyncHandler(async (req, res) => {
  const data = await invoicesService.createManual(req.user!.companyId, req.body, req.user!.sub);
  res.status(201).json({ success: true, data });
}));

invoicesRouter.post('/bulk-issue', validateRequest(bulkIssueInvoicesSchema), asyncHandler(async (req, res) => {
  const data = await invoicesService.bulkIssue(req.body.invoiceIds, req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

invoicesRouter.put('/:id', validateRequest(updateInvoiceSchema), asyncHandler(async (req, res) => {
  const data = await invoicesService.updateDraft(p(req, 'id'), req.user!.companyId, req.body, req.user!.sub);
  res.json({ success: true, data });
}));

invoicesRouter.post('/:id/issue', asyncHandler(async (req, res) => {
  const data = await invoicesService.issue(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

invoicesRouter.post('/:id/void', validateRequest(voidInvoiceSchema), asyncHandler(async (req, res) => {
  const data = await invoicesService.void(p(req, 'id'), req.user!.companyId, req.body.reason, req.user!.sub);
  res.json({ success: true, data });
}));

invoicesRouter.post('/:id/credit-note', validateRequest(createCreditNoteSchema), asyncHandler(async (req, res) => {
  const data = await invoicesService.createCreditNote(p(req, 'id'), req.user!.companyId, req.body, req.user!.sub);
  res.status(201).json({ success: true, data });
}));

invoicesRouter.get('/:id/pdf', asyncHandler(async (req, res) => {
  // Always verify tenant ownership BEFORE launching Puppeteer PDF generation
  const invoice = await invoicesService.findById(p(req, 'id'), req.user!.companyId);
  const pdfBuffer = await invoicePdfService.generatePdfBuffer(invoice.id);
  const fileName = `${(invoice as any).invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${fileName}"`,
    'Content-Length': pdfBuffer.length,
  });
  res.send(pdfBuffer);
}));

invoicesRouter.post('/:id/send', asyncHandler(async (req, res) => {
  const invoice = await invoicesService.findById(p(req, 'id'), req.user!.companyId);
  if (invoice.status === 'draft') {
    throw AppError.validation('Cannot send a draft invoice. Please issue the invoice first.');
  }

  // Get tenant email
  const tenantEmail = (invoice as any).tenant?.email;
  if (!tenantEmail) {
    throw new AppError(422, 'NO_TENANT_EMAIL', 'Tenant has no email address configured');
  }

  // Send notification
  const tenantName = (invoice as any).tenant.tenantType === 'company'
    ? (invoice as any).tenant.companyName || ''
    : `${(invoice as any).tenant.firstName || ''} ${(invoice as any).tenant.lastName || ''}`.trim();

  await notificationService.send({
    templateCode: 'invoice_sent',
    companyId: req.user!.companyId,
    recipientIds: [req.user!.sub],
    channels: ['in_app'],
    variables: {
      invoiceNumber: invoice.invoiceNumber,
      tenantName,
      tenantEmail,
    },
    entityType: 'invoice',
    entityId: invoice.id,
  });

  // Update invoice status to 'sent' — using statically imported prisma (no dynamic import)
  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status: invoice.status === 'draft' || invoice.status === 'issued' ? 'sent' : invoice.status, sentAt: new Date() },
  });
  await invoicesService.invalidateCompanyCache(req.user!.companyId);

  res.json({ success: true, data: { invoiceId: invoice.id, status: updated.status, sentTo: tenantEmail } });
}));

// ════════════════════════════════════════════════
// MANUAL BILLING RUN — /api/v1/billing/run
// ════════════════════════════════════════════════
export const billingRunRouter = Router();

billingRunRouter.post('/', asyncHandler(async (req, res) => {
  const asOfDate = req.body.asOfDate ? new Date(req.body.asOfDate) : new Date();
  const propertyId = req.body.propertyId as string | undefined;
  const allowPending = Boolean(req.body.allowPending);

  if (!allowPending) {
    const pending = await billingSchedulesService.getPendingConfirmationSummary(req.user!.companyId, {
      asOfDate,
      propertyId,
    });
    if (pending.totalPending > 0) {
      const breakdown = pending.categories.map((c) => `${c.categoryName} (${c.pendingCount})`).join(', ');
      throw AppError.validation(
        `Cannot run billing: ${pending.totalPending} due schedule(s) are still pending confirmation (${breakdown}). Please confirm all charge categories in Review & Confirm first, or confirm proceeding with separate invoices.`,
      );
    }
  }

  const dueSchedules = await billingSchedulesService.findDueSchedules(req.user!.companyId, asOfDate, propertyId);
  const { processed, generated, errors } = await invoicesService.runBilling(dueSchedules, asOfDate);

  res.json({ success: true, data: { processed, generated, errors, asOfDate: asOfDate.toISOString().split('T')[0] } });
}));

// ════════════════════════════════════════════════
// PENALTY CONFIGS — /api/v1/billing/penalty-configs
// ════════════════════════════════════════════════
export const penaltyConfigsRouter = Router();

penaltyConfigsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await penaltyService.findConfigs(req.user!.companyId, {
    propertyId: req.query.propertyId as string,
  });
  res.json({ success: true, data });
}));

penaltyConfigsRouter.post('/', validateRequest(createPenaltyConfigSchema), asyncHandler(async (req, res) => {
  const data = await penaltyService.createConfig(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

// ════════════════════════════════════════════════
// TAX CONFIGS — /api/v1/billing/tax-configs
// ════════════════════════════════════════════════
export const taxConfigsRouter = Router();

taxConfigsRouter.get('/', asyncHandler(async (req, res) => {
  const data = await taxService.findAll(req.user!.companyId);
  res.json({ success: true, data });
}));

taxConfigsRouter.post('/', validateRequest(createTaxConfigSchema), asyncHandler(async (req, res) => {
  const data = await taxService.create(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));
