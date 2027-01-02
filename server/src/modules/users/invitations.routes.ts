import { Router, Request, Response } from 'express';
import { asyncHandler } from '../../middleware';
import { invitationsService } from './invitations.service';
import { rolesService } from './services/roles.service';
import { requireInteractiveUser, requirePermission } from '../auth/guards/roleGuard';
import { authSensitiveRateLimiter } from '../../middleware/authRateLimit';
import { isSuperAdminRoles } from '../../common/http/requestHelpers';

export const invitationsRouter = Router();

const isCallerSuperAdmin = (req: Request): boolean => isSuperAdminRoles(req.user?.roles);

// List all invites for the company (hide Super Admin invites from non-Super Admins)
invitationsRouter.get('/', requireInteractiveUser(), requirePermission('users.read', 'users.invite', 'users.create'), asyncHandler(async (req: Request, res: Response) => {
  const isSuperAdmin = isCallerSuperAdmin(req);
  const all = await invitationsService.listInvites(req.user!.companyId);
  const data = isSuperAdmin ? all : all.filter((inv) => inv.role?.name !== 'Super Admin');
  res.json({ success: true, data });
}));

// Send a new invite
invitationsRouter.post('/', requireInteractiveUser(), requirePermission('users.invite', 'users.create'), asyncHandler(async (req: Request, res: Response) => {
  const { email, roleId, departmentId, message } = req.body;
  if (!email) {
    res.status(400).json({ success: false, errors: [{ code: 'VALIDATION', message: 'Email is required' }] });
    return;
  }
  if (!isCallerSuperAdmin(req) && roleId) {
    const callerScope = await rolesService.resolveCallerScope(req.user!.sub, false);
    await rolesService.assertRolesAssignable([String(roleId)], callerScope, req.user!.companyId);
  }
  const result = await invitationsService.sendInvite(req.user!.companyId, req.user!.sub, { email, roleId, departmentId, message });
  res.status(201).json({ success: true, data: { id: result.invite.id, email, inviteUrl: result.inviteUrl, expiresAt: result.invite.expiresAt } });
}));

// Revoke an invite
invitationsRouter.delete('/:id', requireInteractiveUser(), requirePermission('users.invite', 'users.create', 'users.delete'), asyncHandler(async (req: Request, res: Response) => {
  await invitationsService.revokeInvite(String(req.params['id']), req.user!.companyId);
  res.status(204).send();
}));

// Accept invite (public — no auth required)
invitationsRouter.post('/accept', authSensitiveRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const { token, firstName, lastName, password } = req.body;
  if (!token || !firstName || !lastName || !password) {
    res.status(400).json({ success: false, errors: [{ code: 'VALIDATION', message: 'token, firstName, lastName, password required' }] });
    return;
  }
  const user = await invitationsService.acceptInvite(token, { firstName, lastName, password });
  res.json({ success: true, data: { id: user.id, email: user.email } });
}));
