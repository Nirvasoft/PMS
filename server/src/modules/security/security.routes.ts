import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { validateRequest } from '../../middleware/validateRequest';
import { createSecurityService } from './security.service';
import {
  createIncidentSchema, updateIncidentSchema, resolveIncidentSchema,
  createCheckpointSchema, scanCheckpointSchema, createPatrolScheduleSchema,
} from './security.schema';

export function securityRoutes(prisma: PrismaClient) {
  const svc = createSecurityService({ prisma });

  // ── Incidents ──────────────────────────
  const incidentsRouter = Router();
  incidentsRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 20 });
    const result = await svc.listIncidents(req.user!.companyId, {
      propertyId: req.query.propertyId, severity: req.query.severity,
      status: req.query.status, incidentType: req.query.incidentType,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  incidentsRouter.get('/:id', asyncHandler(async (req, res) => {
    const data = await svc.getIncidentById(req.user!.companyId, param(req, 'id'));
    if (!data) return res.status(404).json({ success: false, error: 'Incident not found' });
    res.json({ success: true, data });
  }));
  incidentsRouter.post('/', validateRequest(createIncidentSchema), asyncHandler(async (req, res) => {
    const data = await svc.createIncident(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));
  incidentsRouter.put('/:id', validateRequest(updateIncidentSchema), asyncHandler(async (req, res) => {
    const data = await svc.updateIncident(req.user!.companyId, param(req, 'id'), req.body);
    res.json({ success: true, data });
  }));
  incidentsRouter.post('/:id/resolve', validateRequest(resolveIncidentSchema), asyncHandler(async (req, res) => {
    const data = await svc.resolveIncident(req.user!.companyId, param(req, 'id'), req.body);
    res.json({ success: true, data });
  }));

  // ── Checkpoints ────────────────────────
  const checkpointsRouter = Router();
  checkpointsRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listCheckpoints(req.user!.companyId, req.query.propertyId as string) });
  }));
  checkpointsRouter.post('/', validateRequest(createCheckpointSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createCheckpoint(req.user!.companyId, req.body) });
  }));

  // ── Patrol Schedules ───────────────────
  const patrolSchedulesRouter = Router();
  patrolSchedulesRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listPatrolSchedules(req.user!.companyId, req.query.propertyId as string) });
  }));
  patrolSchedulesRouter.post('/', validateRequest(createPatrolScheduleSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await svc.createPatrolSchedule(req.user!.companyId, req.body) });
  }));

  // ── Patrol Logs ────────────────────────
  const patrolLogsRouter = Router();
  patrolLogsRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
    const result = await svc.listPatrolLogs(req.user!.companyId, {
      propertyId: req.query.propertyId, guardId: req.query.guardId,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));

  // ── Scan ───────────────────────────────
  const scanRouter = Router();
  scanRouter.post('/', validateRequest(scanCheckpointSchema), asyncHandler(async (req, res) => {
    const data = await svc.scanCheckpoint(req.user!.companyId, req.user!.sub, req.body);
    res.status(201).json({ success: true, data });
  }));

  // ── Stats ──────────────────────────────
  const statsRouter = Router();
  statsRouter.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.getStats(req.user!.companyId, req.query) });
  }));

  // ── Access Control Events ─────────────
  const accessEventsRouter = Router();
  accessEventsRouter.get('/', asyncHandler(async (req, res) => {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
    const result = await svc.listAccessEvents(req.user!.companyId, {
      propertyId: req.query.propertyId, eventType: req.query.eventType,
      page, limit,
    });
    res.json({ success: true, ...result });
  }));
  accessEventsRouter.post('/webhook', asyncHandler(async (req, res) => {
    const data = await svc.handleAccessWebhook(req.user!.companyId, req.body);
    res.status(201).json({ success: true, data });
  }));

  return { incidentsRouter, checkpointsRouter, patrolSchedulesRouter, patrolLogsRouter, scanRouter, statsRouter, accessEventsRouter };
}
