import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { biService } from './bi.service';

const router = Router();
const getCompanyId = (req: Request): string => req.user!.companyId;
const getUserId = (req: Request): string => req.user!.sub;

// ═══════ Executive Summary ═══════

router.get('/executive-summary', asyncHandler(async (req, res) => {
  const propertyIds = req.query.propertyIds
    ? (req.query.propertyIds as string).split(',')
    : undefined;
  const data = await biService.getExecutiveSummary(getCompanyId(req), {
    propertyIds,
    dateRange: req.query.dateRange as string,
  });
  res.json({ success: true, data });
}));

// ═══════ Forecasts ═══════

router.get('/forecasts/occupancy', asyncHandler(async (req, res) => {
  const data = await biService.getOccupancyForecast(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    period: req.query.period as string,
  });
  res.json({ success: true, data });
}));

router.get('/forecasts/revenue', asyncHandler(async (req, res) => {
  const data = await biService.getRevenueForecast(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    period: req.query.period as string,
  });
  res.json({ success: true, data });
}));

// ═══════ Anomalies ═══════

router.get('/anomalies', asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
  const result = await biService.listAnomalies(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    acknowledged: req.query.acknowledged as string,
    page,
    limit,
  });
  res.json({ success: true, ...result });
}));

router.post('/anomalies/detect', asyncHandler(async (req, res) => {
  const data = await biService.detectAnomalies(getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/anomalies/:id/acknowledge', asyncHandler(async (req, res) => {
  const data = await biService.acknowledgeAnomaly(param(req, 'id'), getCompanyId(req), getUserId(req));
  res.json({ success: true, data });
}));

router.post('/anomalies/:id/false-positive', asyncHandler(async (req, res) => {
  const data = await biService.markFalsePositive(param(req, 'id'), getCompanyId(req), getUserId(req));
  res.json({ success: true, data });
}));

// ═══════ Saved Reports ═══════

router.get('/reports', asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 20 });
  const result = await biService.listReports(getCompanyId(req), {
    reportType: req.query.reportType as string,
    page,
    limit,
  });
  res.json({ success: true, ...result });
}));

router.post('/reports', asyncHandler(async (req, res) => {
  const data = await biService.createReport(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.get('/reports/:id/run', asyncHandler(async (req, res) => {
  const data = await biService.runReport(param(req, 'id'), getCompanyId(req));
  res.json({ success: true, data });
}));

router.delete('/reports/:id', asyncHandler(async (req, res) => {
  const data = await biService.deleteReport(param(req, 'id'), getCompanyId(req));
  res.json({ success: true, data });
}));

export const biRouter = router;
