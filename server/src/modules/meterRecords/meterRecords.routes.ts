import { Router, Request } from 'express';
import multer from 'multer';
import { asyncHandler, propertyAccessGuard, getUserFloorScope } from '../../middleware';
import { requirePermission } from '../auth/guards/roleGuard';
import { AppError } from '../../common/errors';
import { meterRecordsService } from './meterRecords.service';

const p = (req: Request, key: string) => req.params[key] as string;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function isAdminUser(req: Request): boolean {
  const roles = req.user?.roles ?? [];
  return roles.some((r) => r.toLowerCase().replace(/\s+/g, '_') === 'super_admin');
}

async function resolveEffectiveFloorScope(req: Request): Promise<number[] | null> {
  if (isAdminUser(req)) return null;
  return getUserFloorScope(req.user!.sub);
}

function parseOptionalFloorNumber(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const n = Number(s);
  if (!Number.isInteger(n)) {
    throw AppError.badRequest(`Invalid floorNumber "${s}"`, 'INVALID_FLOOR');
  }
  return n;
}

function assertRequestedFloorAllowed(floorScope: number[] | null, floorNumber: number | undefined): void {
  if (floorScope && floorNumber !== undefined && !floorScope.includes(floorNumber)) {
    throw new AppError(403, 'FLOOR_ACCESS_DENIED', 'You do not have access to the selected floor');
  }
}

// ════════════════════════════════════════════════
// METER RECORDS — nested under /properties/:propertyId/meter-records
// ════════════════════════════════════════════════
export const meterRecordsRouter = Router({ mergeParams: true });
meterRecordsRouter.use(propertyAccessGuard);

/** GET /properties/:propertyId/meter-records/floors — floors available to the current user for export/import */
meterRecordsRouter.get('/floors', requirePermission('meter.read'), asyncHandler(async (req, res) => {
  const floorScope = await resolveEffectiveFloorScope(req);
  const data = await meterRecordsService.getAvailableFloors(p(req, 'propertyId'), req.user!.companyId, floorScope);
  res.json({ success: true, data });
}));

/** GET /properties/:propertyId/meter-records/export?billDate=YYYY-MM-DD&occupiedOnly=true&floorNumber=5 */
meterRecordsRouter.get('/export', requirePermission('meter.read'), asyncHandler(async (req, res) => {
  const billDate = req.query.billDate as string | undefined;
  if (!billDate) throw AppError.badRequest('billDate query param is required', 'BILL_DATE_REQUIRED');
  const occupiedOnly = req.query.occupiedOnly === 'true';
  const floorScope = await resolveEffectiveFloorScope(req);
  const floorNumber = parseOptionalFloorNumber(req.query.floorNumber);
  assertRequestedFloorAllowed(floorScope, floorNumber);

  const { buffer, filename } = await meterRecordsService.exportTemplate(
    p(req, 'propertyId'),
    req.user!.companyId,
    billDate,
    occupiedOnly,
    { floorNumber, floorScope },
  );
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
}));

/** POST /properties/:propertyId/meter-records/preview — parses the file, writes nothing. */
meterRecordsRouter.post('/preview', requirePermission('meter.read'), upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw AppError.badRequest('No file uploaded', 'NO_FILE');
  const floorScope = await resolveEffectiveFloorScope(req);
  const floorNumber = parseOptionalFloorNumber(req.query.floorNumber ?? req.body?.floorNumber);
  assertRequestedFloorAllowed(floorScope, floorNumber);

  const data = await meterRecordsService.previewExcel(
    p(req, 'propertyId'),
    req.user!.companyId,
    req.file.buffer,
    { floorNumber, floorScope },
  );
  res.json({ success: true, data });
}));

/** POST /properties/:propertyId/meter-records/import */
meterRecordsRouter.post('/import', requirePermission('meter.create'), upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw AppError.badRequest('No file uploaded', 'NO_FILE');
  const floorScope = await resolveEffectiveFloorScope(req);
  const floorNumber = parseOptionalFloorNumber(req.query.floorNumber ?? req.body?.floorNumber);
  assertRequestedFloorAllowed(floorScope, floorNumber);

  const data = await meterRecordsService.importExcel(
    p(req, 'propertyId'),
    req.user!.companyId,
    req.user!.sub,
    req.file.buffer,
    { floorNumber, floorScope },
  );
  res.json({ success: true, data });
}));

// ════════════════════════════════════════════════
// METER RECORDS REPORT — mounted at /api/v1/meter-records
// ════════════════════════════════════════════════
export const meterRecordsReportRouter = Router();

const qStr = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** GET /api/v1/meter-records/filters?propertyId=... */
meterRecordsReportRouter.get(
  '/filters',
  requirePermission('reports-meter-records.read', 'meter.read'),
  asyncHandler(async (req, res) => {
    const floorScope = await resolveEffectiveFloorScope(req);
    const data = await meterRecordsService.getReportFilters(
      req.user!.companyId,
      qStr(req.query.propertyId),
      floorScope,
    );
    res.json({ success: true, data });
  }),
);

/** GET /api/v1/meter-records?... */
meterRecordsReportRouter.get(
  '/',
  requirePermission('reports-meter-records.read', 'meter.read'),
  asyncHandler(async (req, res) => {
    const floorScope = await resolveEffectiveFloorScope(req);
    const sortOrder = req.query.sortOrder === 'desc' ? 'desc' : 'asc';
    const result = await meterRecordsService.listReportRecords(req.user!.companyId, {
      propertyId: qStr(req.query.propertyId),
      billDateFrom: qStr(req.query.billDateFrom),
      billDateTo: qStr(req.query.billDateTo),
      startDateFrom: qStr(req.query.startDateFrom),
      endDateTo: qStr(req.query.endDateTo),
      floor: qStr(req.query.floor),
      unitNumber: qStr(req.query.unitNumber),
      tenantCode: qStr(req.query.tenantCode),
      meterType: qStr(req.query.meterType),
      category: qStr(req.query.category),
      meterNo: qStr(req.query.meterNo),
      sortBy: qStr(req.query.sortBy),
      sortOrder,
      floorScope,
    });
    res.json({ success: true, ...result });
  }),
);
