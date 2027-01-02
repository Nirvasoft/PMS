import { Router, Request, Response } from 'express';
import { asyncHandler } from '../../middleware';
import { isUuid } from '../../common/http/requestHelpers';
import { searchService, type GlobalSearchGroup, type GlobalSearchRecordItem } from './search.service';

export type { GlobalSearchGroup, GlobalSearchRecordItem };
export const searchRouter = Router();

/**
 * GET /api/v1/search?q=<query>&propertyId=<optional>
 * Permission-checked, property/floor-scoped global record search across Core 5 entities:
 * Tenants, Leases, Invoices, Units, Users.
 */
searchRouter.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const requestedPropId = isUuid(req.query.propertyId) ? req.query.propertyId : undefined;

    const data = await searchService.globalSearch({
      q,
      companyId: req.user!.companyId,
      userId: req.user!.sub,
      roles: req.user!.roles || [],
      permissions: req.user!.permissions || [],
      requestedPropId,
    });

    res.json({ success: true, data });
  }),
);
