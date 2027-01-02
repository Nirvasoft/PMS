import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { validateRequest } from '../../middleware/validateRequest';
import { createHousekeepingService } from './housekeeping.service';
import { createZoneSchema, createScheduleSchema, completeTaskSchema, createInspectionSchema } from './housekeeping.schema';

export function housekeepingRoutes(prisma: PrismaClient) {
  const svc = createHousekeepingService({ prisma });

  const zonesRouter = Router();
  zonesRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listZones(req.user!.companyId, req.query.propertyId as string) });
  }));
  zonesRouter.post('/', validateRequest(createZoneSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createZone(req.user!.companyId, req.body) });
  }));

  const schedulesRouter = Router();
  schedulesRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listSchedules(req.user!.companyId, req.query) });
  }));
  schedulesRouter.post('/', validateRequest(createScheduleSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createSchedule(req.user!.companyId, req.body) });
  }));

  const tasksRouter = Router();
  tasksRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
    const result = await svc.listTasks(req.user!.companyId, {
      propertyId: req.query.propertyId, date: req.query.date,
      assignedTo: req.query.assignedTo, status: req.query.status,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  tasksRouter.post('/generate', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.generateTodayTasks(req.user!.companyId, req.body?.propertyId) });
  }));
  tasksRouter.post('/', asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createTask(req.user!.companyId, req.body) });
  }));
  tasksRouter.post('/:id/start', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.startTask(req.user!.companyId, param(req, 'id')) });
  }));
  tasksRouter.post('/:id/complete', validateRequest(completeTaskSchema), asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.completeTask(req.user!.companyId, param(req, 'id'), req.body) });
  }));

  const inspectionsRouter = Router();
  inspectionsRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listInspections(req.user!.companyId, req.query) });
  }));
  inspectionsRouter.post('/', validateRequest(createInspectionSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createInspection(req.user!.companyId, req.user!.sub, req.body) });
  }));

  const statsRouter = Router();
  statsRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.getStats(req.user!.companyId, req.query) });
  }));

  return { zonesRouter, schedulesRouter, tasksRouter, inspectionsRouter, statsRouter };
}
