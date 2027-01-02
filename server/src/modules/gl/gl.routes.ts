import { Router, Request, Response } from 'express';
import { asyncHandler } from '../../middleware';
import { AppError } from '../../common/errors';
import { requirePermission } from '../auth/guards/roleGuard';
import { validateRequest } from '../../middleware/validateRequest';
import { glService } from './gl.service';
import { glExportService } from './glExport.service';
import {
  createAccountSchema, updateAccountSchema,
  createDepartmentCenterSchema, updateDepartmentCenterSchema,
  createCostCenterSchema, updateCostCenterSchema,
  createPaymentMethodSchema, updatePaymentMethodSchema,
  createFiscalPeriodSchema,
  createJournalEntrySchema,
} from './gl.schema';

const p = (req: Request, key: string) => req.params[key] as string;
const q = (req: Request, key: string) => (req.query[key] as string) || '';

// ════════════════════════════════════════════════
// CHART OF ACCOUNTS — /api/v1/gl/accounts
// ════════════════════════════════════════════════
export const glRouter = Router();

glRouter.get('/accounts', asyncHandler(async (req, res) => {
  const data = await glService.getAccounts(req.user!.companyId, {
    propertyId: q(req, 'propertyId') || undefined,
    accountType: q(req, 'accountType') || undefined,
    tree: req.query.tree === 'true',
  });
  res.json({ success: true, data });
}));

glRouter.post('/accounts', requirePermission('finance-coa.write'), validateRequest(createAccountSchema), asyncHandler(async (req, res) => {
  const data = await glService.createAccount(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.put('/accounts/:id', requirePermission('finance-coa.write'), validateRequest(updateAccountSchema), asyncHandler(async (req, res) => {
  const data = await glService.updateAccount(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// DEPARTMENT CENTERS — /api/v1/gl/department-centers
// ════════════════════════════════════════════════

glRouter.get('/department-centers', asyncHandler(async (req, res) => {
  const isActiveParam = q(req, 'isActive');
  const data = await glService.getDepartmentCenters(req.user!.companyId, {
    propertyId: q(req, 'propertyId') || undefined,
    isActive: isActiveParam === 'true' ? true : isActiveParam === 'false' ? false : undefined,
    search: q(req, 'search') || undefined,
  });
  res.json({ success: true, data });
}));

glRouter.post('/department-centers', requirePermission('finance-departments.create'), validateRequest(createDepartmentCenterSchema), asyncHandler(async (req, res) => {
  const data = await glService.createDepartmentCenter(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.put('/department-centers/:id', requirePermission('finance-departments.update'), validateRequest(updateDepartmentCenterSchema), asyncHandler(async (req, res) => {
  const data = await glService.updateDepartmentCenter(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

glRouter.delete('/department-centers/:id', requirePermission('finance-departments.delete'), asyncHandler(async (req, res) => {
  const data = await glService.deleteDepartmentCenter(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// COST CENTERS — /api/v1/gl/cost-centers
// ════════════════════════════════════════════════

glRouter.get('/cost-centers', asyncHandler(async (req, res) => {
  const isActiveParam = q(req, 'isActive');
  const data = await glService.getCostCenters(req.user!.companyId, {
    propertyId: q(req, 'propertyId') || undefined,
    isActive: isActiveParam === 'true' ? true : isActiveParam === 'false' ? false : undefined,
    departmentCenterId: q(req, 'departmentCenterId') || undefined,
    search: q(req, 'search') || undefined,
  });
  res.json({ success: true, data });
}));

glRouter.post('/cost-centers', requirePermission('finance-cost-centers.create'), validateRequest(createCostCenterSchema), asyncHandler(async (req, res) => {
  const data = await glService.createCostCenter(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.put('/cost-centers/:id', requirePermission('finance-cost-centers.update'), validateRequest(updateCostCenterSchema), asyncHandler(async (req, res) => {
  const data = await glService.updateCostCenter(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

glRouter.delete('/cost-centers/:id', requirePermission('finance-cost-centers.delete'), asyncHandler(async (req, res) => {
  const data = await glService.deleteCostCenter(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// PAYMENT METHODS — /api/v1/gl/payment-methods
// ════════════════════════════════════════════════

glRouter.get('/payment-methods', asyncHandler(async (req, res) => {
  const isActiveParam = q(req, 'isActive');
  const data = await glService.getPaymentMethods(req.user!.companyId, {
    propertyId: q(req, 'propertyId') || undefined,
    isActive: isActiveParam === 'true' ? true : isActiveParam === 'false' ? false : undefined,
    search: q(req, 'search') || undefined,
  });
  res.json({ success: true, data });
}));

glRouter.post('/payment-methods', requirePermission('finance-payment-methods.create'), validateRequest(createPaymentMethodSchema), asyncHandler(async (req, res) => {
  const data = await glService.createPaymentMethod(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.put('/payment-methods/:id', requirePermission('finance-payment-methods.update'), validateRequest(updatePaymentMethodSchema), asyncHandler(async (req, res) => {
  const data = await glService.updatePaymentMethod(p(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

glRouter.delete('/payment-methods/:id', requirePermission('finance-payment-methods.delete'), asyncHandler(async (req, res) => {
  const data = await glService.deletePaymentMethod(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// FISCAL PERIODS — /api/v1/gl/fiscal-periods
// ════════════════════════════════════════════════

glRouter.get('/fiscal-periods', asyncHandler(async (req, res) => {
  const data = await glService.getFiscalPeriods(req.user!.companyId);
  res.json({ success: true, data });
}));

glRouter.post('/fiscal-periods', requirePermission('finance-fiscal-periods.write'), validateRequest(createFiscalPeriodSchema), asyncHandler(async (req, res) => {
  const data = await glService.createFiscalPeriod(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.post('/fiscal-periods/generate', requirePermission('finance-fiscal-periods.write'), asyncHandler(async (req, res) => {
  const year = parseInt(req.body.year);
  if (!year || year < 2020 || year > 2099) throw AppError.validation('Invalid year (2020-2099)');
  const data = await glService.generateFiscalYear(req.user!.companyId, year);
  res.json({ success: true, data });
}));

glRouter.post('/fiscal-periods/:id/close', requirePermission('finance-fiscal-periods.write'), asyncHandler(async (req, res) => {
  const data = await glService.closeFiscalPeriod(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

glRouter.post('/fiscal-periods/:id/reopen', requirePermission('finance-fiscal-periods.write'), asyncHandler(async (req, res) => {
  const data = await glService.reopenFiscalPeriod(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// JOURNAL ENTRIES — /api/v1/gl/journal-entries
// ════════════════════════════════════════════════

glRouter.get('/journal-entries', asyncHandler(async (req, res) => {
  const result = await glService.getJournalEntries(req.user!.companyId, req.query);
  res.json({ success: true, ...result });
}));

glRouter.get('/journal-entries/:id', asyncHandler(async (req, res) => {
  const data = await glService.getJournalEntry(p(req, 'id'), req.user!.companyId);
  res.json({ success: true, data });
}));

glRouter.post('/journal-entries', requirePermission('finance-journal.write'), validateRequest(createJournalEntrySchema), asyncHandler(async (req, res) => {
  const data = await glService.createJournalEntry(req.user!.companyId, req.user!.sub, req.body);
  res.status(201).json({ success: true, data });
}));

glRouter.post('/journal-entries/:id/post', requirePermission('finance-journal.write'), asyncHandler(async (req, res) => {
  const data = await glService.postJournalEntry(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

glRouter.post('/journal-entries/:id/reverse', requirePermission('finance-journal.write'), asyncHandler(async (req, res) => {
  const data = await glService.reverseJournalEntry(p(req, 'id'), req.user!.companyId, req.user!.sub);
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// REPORTS — /api/v1/gl/trial-balance, /gl/reports/*
// ════════════════════════════════════════════════

function sendXlsxBuffer(res: Response, buffer: Buffer, filename: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(buffer);
}

glRouter.get('/trial-balance', asyncHandler(async (req, res) => {
  const fromDate = q(req, 'fromDate') || undefined;
  const toDate = q(req, 'toDate') || undefined;
  const data = await glService.getTrialBalance(req.user!.companyId, {
    fromDate,
    toDate,
    propertyId: q(req, 'propertyId') || undefined,
  });

  if (req.query.format === 'xlsx') {
    const { buffer, filename } = await glExportService.buildTrialBalanceXlsx(data, fromDate, toDate);
    return sendXlsxBuffer(res, buffer, filename);
  }

  if (req.query.format === 'csv') {
    const { csv, filename } = glExportService.buildTrialBalanceCsv(data, toDate);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  }

  res.json({ success: true, data });
}));

glRouter.get('/detailed-trial-balance', asyncHandler(async (req, res) => {
  const fiscalYearRaw = q(req, 'fiscalYear');
  const data = await glService.getDetailedTrialBalance(req.user!.companyId, {
    mode: q(req, 'mode') === 'date' ? 'date' : 'period',
    fiscalYear: fiscalYearRaw ? parseInt(fiscalYearRaw, 10) : undefined,
    periodFrom: q(req, 'periodFrom') || undefined,
    periodTo: q(req, 'periodTo') || undefined,
    fromDate: q(req, 'fromDate') || undefined,
    toDate: q(req, 'toDate') || undefined,
    category: q(req, 'category') || undefined,
    includeZero: q(req, 'includeZero') === 'true',
    allAccounts: q(req, 'allAccounts') !== 'false',
    accountFrom: q(req, 'accountFrom') || undefined,
    accountTo: q(req, 'accountTo') || undefined,
    costCenterId: q(req, 'costCenterId') || undefined,
    departmentCenterId: q(req, 'departmentCenterId') || undefined,
    propertyId: q(req, 'propertyId') || undefined,
  });

  if (req.query.format === 'xlsx') {
    const { buffer, filename } = await glExportService.buildDetailedTrialBalanceXlsx(data);
    return sendXlsxBuffer(res, buffer, filename);
  }

  res.json({ success: true, data });
}));

glRouter.get('/reports/pnl', asyncHandler(async (req, res) => {
  const data = await glService.getProfitAndLoss(req.user!.companyId, {
    fromDate: q(req, 'fromDate') || new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0],
    toDate: q(req, 'toDate') || new Date().toISOString().split('T')[0],
    propertyId: q(req, 'propertyId') || undefined,
    compareFromDate: q(req, 'compareFromDate') || undefined,
    compareToDate: q(req, 'compareToDate') || undefined,
  });
  res.json({ success: true, data });
}));

glRouter.get('/reports/balance-sheet', asyncHandler(async (req, res) => {
  const asOfDate = q(req, 'asOfDate') || new Date().toISOString().split('T')[0];
  const data = await glService.getBalanceSheet(req.user!.companyId, {
    asOfDate,
    propertyId: q(req, 'propertyId') || undefined,
  });

  if (req.query.format === 'xlsx') {
    const { buffer, filename } = await glExportService.buildBalanceSheetXlsx(data, asOfDate);
    return sendXlsxBuffer(res, buffer, filename);
  }

  res.json({ success: true, data });
}));

glRouter.get('/reports/cash-flow', asyncHandler(async (req, res) => {
  const data = await glService.getCashFlow(req.user!.companyId, {
    fromDate: q(req, 'fromDate') || new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0],
    toDate: q(req, 'toDate') || new Date().toISOString().split('T')[0],
    propertyId: q(req, 'propertyId') || undefined,
  });
  res.json({ success: true, data });
}));
