import { Router, Request } from 'express';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { condoService } from './condo.service';
import { validateRequest } from '../../middleware/validateRequest';
import {
  addMeterReadingSchema, upsertSmartDeviceSchema,
  createFundAccountSchema, addFundTransactionSchema,
  createMeetingSchema, addResolutionSchema, castVoteSchema, submitProxySchema, updateMeetingStatusSchema,
  createBylawSchema, createViolationSchema, fineViolationSchema, appealViolationSchema, resolveViolationSchema,
} from './condo.schema';

const router = Router();
const getCompanyId = (req: Request): string => req.user!.companyId;
const getUserId = (req: Request): string => req.user!.sub;

// ═══════ Smart Meters ═══════

// IMPORTANT: static path "/meters/devices" must come before parameterized "/meters/:meterId/*"
router.get('/meters/devices', asyncHandler(async (req, res) => {
  const data = await condoService.listSmartDevices(getCompanyId(req), req.query.propertyId as string);
  res.json({ success: true, data });
}));

router.get('/meters/:meterId/readings', asyncHandler(async (req, res) => {
  const { limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 100, maxLimit: 500 });
  const data = await condoService.listMeterReadings(
    getCompanyId(req), param(req, 'meterId'),
    { from: req.query.from as string, to: req.query.to as string, limit },
  );
  res.json({ success: true, data });
}));

router.post('/meters/:meterId/readings', validateRequest(addMeterReadingSchema), asyncHandler(async (req, res) => {
  const data = await condoService.addMeterReading(getCompanyId(req), param(req, 'meterId'), req.body);
  res.status(201).json({ success: true, data });
}));

router.put('/meters/:meterId/device', validateRequest(upsertSmartDeviceSchema), asyncHandler(async (req, res) => {
  const data = await condoService.upsertSmartDevice(getCompanyId(req), param(req, 'meterId'), req.body);
  res.json({ success: true, data });
}));

router.post('/meters/:meterId/sync', asyncHandler(async (req, res) => {
  const data = await condoService.syncMeter(getCompanyId(req), param(req, 'meterId'));
  res.json({ success: true, data });
}));

router.post('/meters/check-offline', asyncHandler(async (req, res) => {
  const data = await condoService.checkOfflineMeters(getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/meters/:unitId/generate-invoice', asyncHandler(async (req, res) => {
  const data = await condoService.generateUtilityInvoice(
    getCompanyId(req), param(req, 'unitId'),
    { from: req.body.from, to: req.body.to },
  );
  res.status(201).json({ success: true, data });
}));

// ═══════ Funds ═══════

router.get('/funds', asyncHandler(async (req, res) => {
  const data = await condoService.listFunds(
    getCompanyId(req), req.query.propertyId as string, Number(req.query.year) || undefined,
  );
  res.json({ success: true, data });
}));

router.post('/funds', validateRequest(createFundAccountSchema), asyncHandler(async (req, res) => {
  const data = await condoService.createFund(getCompanyId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.get('/funds/:id/transactions', asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
  const result = await condoService.listFundTransactions(
    getCompanyId(req), param(req, 'id'),
    { from: req.query.from as string, to: req.query.to as string, type: req.query.type as string, page, limit },
  );
  res.json({ success: true, ...result });
}));

router.post('/funds/:id/transactions', validateRequest(addFundTransactionSchema), asyncHandler(async (req, res) => {
  const data = await condoService.addFundTransaction(getCompanyId(req), param(req, 'id'), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.patch('/funds/transactions/:txnId/approve', asyncHandler(async (req, res) => {
  const data = await condoService.approveFundTransaction(getCompanyId(req), param(req, 'txnId'), getUserId(req));
  res.json({ success: true, data });
}));

router.patch('/funds/transactions/:txnId/reject', asyncHandler(async (req, res) => {
  const { reason } = req.body;
  const data = await condoService.rejectFundTransaction(getCompanyId(req), param(req, 'txnId'), getUserId(req), reason || '');
  res.json({ success: true, data });
}));

// ═══════ Meetings (AGM/EGM) ═══════

router.get('/meetings', asyncHandler(async (req, res) => {
  const data = await condoService.listMeetings(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    year: Number(req.query.year) || undefined,
    meetingType: req.query.meetingType as string,
  });
  res.json({ success: true, data });
}));

router.post('/meetings', validateRequest(createMeetingSchema), asyncHandler(async (req, res) => {
  const data = await condoService.createMeeting(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.get('/meetings/:id', asyncHandler(async (req, res) => {
  const data = await condoService.getMeetingDetail(param(req, 'id'), getCompanyId(req));
  res.json({ success: true, data });
}));

router.patch('/meetings/:id/status', validateRequest(updateMeetingStatusSchema), asyncHandler(async (req, res) => {
  const data = await condoService.updateMeetingStatus(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.get('/meetings/:id/results', asyncHandler(async (req, res) => {
  const data = await condoService.getMeetingResults(param(req, 'id'), getCompanyId(req));
  res.json({ success: true, data });
}));

router.post('/meetings/:id/resolutions', validateRequest(addResolutionSchema), asyncHandler(async (req, res) => {
  const data = await condoService.addResolution(getCompanyId(req), param(req, 'id'), req.body);
  res.status(201).json({ success: true, data });
}));

router.post('/meetings/:meetingId/resolutions/:resolutionId/vote', validateRequest(castVoteSchema), asyncHandler(async (req, res) => {
  const data = await condoService.castVote(
    getCompanyId(req), param(req, 'meetingId'), param(req, 'resolutionId'), getUserId(req), req.body,
  );
  res.status(201).json({ success: true, data });
}));

router.post('/meetings/:id/proxies', validateRequest(submitProxySchema), asyncHandler(async (req, res) => {
  const data = await condoService.submitProxy(getCompanyId(req), param(req, 'id'), req.body);
  res.status(201).json({ success: true, data });
}));

router.post('/meetings/:id/send-notice', asyncHandler(async (req, res) => {
  const data = await condoService.sendMeetingNotice(param(req, 'id'), getCompanyId(req), getUserId(req));
  res.json({ success: true, data });
}));

router.post('/meetings/:id/minutes', asyncHandler(async (req, res) => {
  const data = await condoService.publishMinutes(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

// ═══════ Bylaws ═══════

router.get('/bylaws', asyncHandler(async (req, res) => {
  const data = await condoService.listBylaws(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    category: req.query.category as string,
    isActive: req.query.isActive === 'true' ? true : req.query.isActive === 'false' ? false : undefined,
  });
  res.json({ success: true, data });
}));

router.post('/bylaws', validateRequest(createBylawSchema), asyncHandler(async (req, res) => {
  const data = await condoService.createBylaw(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.patch('/bylaws/:id', asyncHandler(async (req, res) => {
  const data = await condoService.updateBylaw(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

// ═══════ Violations ═══════

router.get('/violations', asyncHandler(async (req, res) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
  const result = await condoService.listViolations(getCompanyId(req), {
    propertyId: req.query.propertyId as string,
    bylawId: req.query.bylawId as string,
    unitId: req.query.unitId as string,
    status: req.query.status as string,
    page,
    limit,
  });
  res.json({ success: true, ...result });
}));

router.post('/violations', validateRequest(createViolationSchema), asyncHandler(async (req, res) => {
  const data = await condoService.createViolation(getCompanyId(req), getUserId(req), req.body);
  res.status(201).json({ success: true, data });
}));

router.post('/violations/:id/fine', validateRequest(fineViolationSchema), asyncHandler(async (req, res) => {
  const data = await condoService.fineViolation(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.post('/violations/:id/appeal', validateRequest(appealViolationSchema), asyncHandler(async (req, res) => {
  const data = await condoService.appealViolation(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

router.post('/violations/:id/resolve', validateRequest(resolveViolationSchema), asyncHandler(async (req, res) => {
  const data = await condoService.resolveViolation(param(req, 'id'), getCompanyId(req), req.body);
  res.json({ success: true, data });
}));

export const condoRouter = router;
