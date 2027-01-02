import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware';
import { param, parsePagination } from '../../common/http/requestHelpers';
import { notificationService } from './services/notification.service';
import { templateService } from './services/template.service';
import { notificationsManagementService } from './services/notificationsManagement.service';
import { requireModuleAccess } from '../auth/guards/roleGuard';

const notifAdminGuard = requireModuleAccess({
  read: ['notifications.logs', 'notifications.manage', 'notifications.send'],
  write: ['notifications.send', 'notifications.manage'],
});

export const notificationsRouter = Router();

// ─── Send Notification (admin / internal) ──────

notificationsRouter.post('/send', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const result = await notificationService.send({
    ...req.body,
    // Always enforce caller's companyId — never allow cross-tenant notification spoofing
    companyId: req.user!.companyId,
  });
  res.status(202).json({ success: true, data: result });
}));

// ─── In-App Notifications (user's own) ─────────

notificationsRouter.get('/in-app', asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, {
    defaultLimit: 20,
    maxLimit: 100,
  });
  const result = await notificationsManagementService.listInApp(req.user!.sub, req.user!.roles || [], {
    isRead: typeof req.query.isRead === 'string' ? req.query.isRead : undefined,
    page,
    limit,
    skip,
  });
  res.json({ success: true, ...result });
}));

notificationsRouter.put('/in-app/:id/read', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.markInAppRead(param(req, 'id'), req.user!.sub);
  res.json({ success: true });
}));

notificationsRouter.post('/in-app/read-all', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.markAllInAppRead(req.user!.sub);
  res.json({ success: true });
}));

notificationsRouter.delete('/in-app/:id', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.deleteInApp(param(req, 'id'), req.user!.sub);
  res.status(204).send();
}));

// ─── Notification Preferences ──────────────────

notificationsRouter.get('/preferences', asyncHandler(async (req: Request, res: Response) => {
  const data = await notificationsManagementService.getUserPreferences(
    req.user!.sub,
    req.user!.companyId,
    req.user!.roles || [],
  );
  res.json({ success: true, data });
}));

notificationsRouter.put('/preferences', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.updateUserPreferences(req.user!.sub, req.user!.roles || [], req.body);
  res.json({ success: true });
}));

// ─── Notification Logs (admin) ─────────────────

notificationsRouter.get('/logs', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, {
    defaultLimit: 50,
    maxLimit: 100,
  });
  const result = await notificationsManagementService.listLogs(req.user!.companyId, {
    recipientId: typeof req.query.recipientId === 'string' ? req.query.recipientId : undefined,
    channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    page,
    limit,
    skip,
  });
  res.json({ success: true, ...result });
}));

notificationsRouter.post('/logs/:id/retry', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.retryLog(param(req, 'id'), req.user!.companyId);
  res.json({ success: true });
}));

// ─── Templates (admin CRUD) ───────────────────

export const templatesRouter = Router();

templatesRouter.use(notifAdminGuard);

templatesRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.findAll(req.user!.companyId);
  res.json({ success: true, data });
}));

templatesRouter.post('/', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.create({
    ...req.body,
    companyId: req.user!.companyId,
  });
  res.status(201).json({ success: true, data });
}));

templatesRouter.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.update(param(req, 'id'), req.user!.companyId, req.body);
  res.json({ success: true, data });
}));

templatesRouter.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.deleteTemplate(param(req, 'id'), req.user!.companyId);
  res.status(204).send();
}));

// ─── Scheduled Notifications ──────────────────

notificationsRouter.post('/schedule', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const scheduled = await notificationsManagementService.createScheduledNotification(
    req.user!.companyId,
    req.user!.sub,
    req.body,
  );
  res.status(201).json({ success: true, data: scheduled });
}));

notificationsRouter.get('/schedule', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, {
    defaultLimit: 20,
    maxLimit: 100,
  });
  const result = await notificationsManagementService.listScheduledNotifications(req.user!.companyId, {
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    page,
    limit,
    skip,
  });
  res.json({ success: true, ...result });
}));

notificationsRouter.delete('/schedule/:id', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.cancelScheduledNotification(param(req, 'id'), req.user!.companyId);
  res.json({ success: true });
}));

// ─── Push Device Tokens ───────────────────────

notificationsRouter.post('/push-tokens', asyncHandler(async (req: Request, res: Response) => {
  const deviceToken = await notificationsManagementService.upsertPushToken(req.user!.sub, req.body);
  res.status(201).json({ success: true, data: deviceToken });
}));

notificationsRouter.get('/push-tokens', asyncHandler(async (req: Request, res: Response) => {
  const tokens = await notificationsManagementService.listPushTokens(req.user!.sub);
  res.json({ success: true, data: tokens });
}));

notificationsRouter.delete('/push-tokens/:token', asyncHandler(async (req: Request, res: Response) => {
  await notificationsManagementService.deletePushToken(req.user!.sub, param(req, 'token'));
  res.status(204).send();
}));
