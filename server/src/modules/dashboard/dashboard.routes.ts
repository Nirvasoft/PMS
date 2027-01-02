import { Router, Request, Response } from 'express';
import { asyncHandler, getUserPropertyScope } from '../../middleware';
import { AppError } from '../../common/errors';
import { isUuid, parsePagination } from '../../common/http/requestHelpers';
import { isSuperAdminRequest } from '../auth/guards/roleGuard';
import { dashboardService } from './dashboard.service';

// ═══════════════════════════════════════════════════
// DASHBOARD ROUTES
// ═══════════════════════════════════════════════════

function cleanPropertyId(val?: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  return isUuid(val) ? val : undefined;
}

/** Intersect requested propertyId with a property-scoped user's allowed properties. */
async function resolveScopedPropertyId(req: Request, rawPropertyId?: unknown): Promise<string | undefined> {
  const requested = cleanPropertyId(rawPropertyId);
  if (isSuperAdminRequest(req)) return requested;
  const scope = await getUserPropertyScope(req.user!.sub);
  if (scope === null) return requested;
  if (scope.length === 0) throw AppError.forbidden('You do not have access to any property.');
  if (requested) {
    if (!scope.includes(requested)) throw AppError.forbidden('You do not have access to this property.');
    return requested;
  }
  // Narrow company-wide query to the user's scoped property so restricted staff cannot pull other properties
  return scope[0];
}

export const dashboardRouter = Router();

/** GET /dashboard/widgets — Widget catalog (grouped by category) */
dashboardRouter.get('/widgets', asyncHandler(async (req: Request, res: Response) => {
  const catalog = await dashboardService.getWidgetCatalog(req.user?.companyId);
  res.json({ success: true, data: catalog });
}));

/** GET /dashboard/widget-data/:code — Get data for a specific widget */
dashboardRouter.get('/widget-data/:code', asyncHandler(async (req: Request, res: Response) => {
  const scopedPropertyId = await resolveScopedPropertyId(req, req.query.propertyId);
  const data = await dashboardService.getWidgetData(
    req.params.code as string,
    req.user!.companyId,
    {
      propertyId: scopedPropertyId,
      dateRange: req.query.dateRange as string,
      userId: req.user!.sub,
      refresh: req.query.refresh === 'true',
      userPermissions: isSuperAdminRequest(req) ? null : (req.user!.permissions ?? []),
    },
  );
  res.json({ success: true, data });
}));

/** GET /dashboard/layout — Get user's dashboard layout */
dashboardRouter.get('/layout', asyncHandler(async (req: Request, res: Response) => {
  const layout = await dashboardService.getLayout(
    req.user!.sub,
    (req.query.dashboardKey as string) || 'main',
  );
  res.json({ success: true, data: layout });
}));

/** PUT /dashboard/layout — Save user's dashboard layout */
dashboardRouter.put('/layout', asyncHandler(async (req: Request, res: Response) => {
  await dashboardService.saveLayout(
    req.user!.sub,
    req.body.dashboardKey || 'main',
    req.body.layout,
  );
  res.json({ success: true });
}));

/** POST /dashboard/layout/reset — Reset to default layout */
dashboardRouter.post('/layout/reset', asyncHandler(async (req: Request, res: Response) => {
  const data = await dashboardService.resetLayout(
    req.user!.sub,
    req.body?.dashboardKey || 'main',
  );
  res.json({ success: true, data });
}));

// ═══════════════════════════════════════════════════
// REPORTS ROUTES
// ═══════════════════════════════════════════════════

export const reportsRouter = Router();

/** GET /reports — List saved reports */
reportsRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 20, maxLimit: 100 });
  const result = await dashboardService.listReports(req.user!.companyId, {
    reportType: req.query.reportType as string,
    page,
    limit,
  });
  res.json({ success: true, ...result });
}));

/** POST /reports — Save a report configuration */
reportsRouter.post('/', asyncHandler(async (req: Request, res: Response) => {
  const report = await dashboardService.createReport(
    req.user!.companyId,
    req.user!.sub,
    req.body,
  );
  res.status(201).json({ success: true, data: report });
}));

/** DELETE /reports/:id — Delete a saved report */
reportsRouter.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  await dashboardService.deleteReport(req.params.id as string, req.user!.companyId);
  res.status(204).send();
}));

/**
 * POST /reports/:type/export — Generate and download a report export.
 * Body: { format: 'xlsx' | 'csv', parameters?: { propertyId?, dateRange? } }
 */
reportsRouter.post('/:type/export', asyncHandler(async (req: Request, res: Response) => {
  const { exportToExcel, exportToCsv } = await import('./export.service');
  const widgetCode = req.params.type as string;
  const format = (req.body.format || 'xlsx') as string;
  const parameters = (req.body.parameters || {}) as Record<string, string>;

  const scopedPropertyId = await resolveScopedPropertyId(req, parameters.propertyId);
  const exportParams = {
    companyId: req.user!.companyId,
    propertyId: scopedPropertyId,
    dateFrom: parameters.dateFrom || parameters.dateRange?.split(',')[0],
    dateTo: parameters.dateTo || parameters.dateRange?.split(',')[1],
    userId: req.user!.sub,
  };

  if (format === 'csv') {
    const { content, filename } = await exportToCsv(widgetCode, exportParams);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  } else {
    const { buffer, filename } = await exportToExcel(widgetCode, exportParams);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }
}));

