import { Router, Request, Response } from 'express';
import { asyncHandler } from '../../../middleware';
import { validateRequest } from '../../../middleware/validateRequest';
import { redis } from '../../../common/redis';
import { requireRole } from '../guards/roleGuard';
import { ssoService } from '../services/sso.service';
import { authSettingsService } from '../services/authSettings.service';
import type { RequestContext } from '../interfaces/auth.interfaces';
import {
  createSsoConfigSchema,
  updateSsoConfigSchema,
  toggleSsoConfigSchema,
  uuidParamSchema,
} from '../auth.schema';

export const ssoRouter = Router();
const adminOnly = requireRole('Super Admin', 'Admin');

function getContext(req: Request): RequestContext {
  return {
    ipAddress: req.requestContext?.ipAddress || '0.0.0.0',
    userAgent: req.requestContext?.userAgent || 'unknown',
  };
}

/**
 * GET /auth/sso/providers?companyCode=ACME
 * Public — Returns enabled SSO providers for the login page.
 */
ssoRouter.get('/providers', asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.listPublicSsoProviders(req.query.companyCode);
  res.json({ success: true, data });
}));

/**
 * GET /auth/sso/initiate?provider=azure_ad
 * Public — Generates the IdP authorization URL and binds state server-side in Redis.
 */
ssoRouter.get('/initiate', asyncHandler(async (req: Request, res: Response) => {
  const { provider, companyId } = req.query;
  if (!provider || !companyId) {
    res.status(400).json({ success: false, errors: [{ message: 'provider and companyId are required' }] });
    return;
  }

  const redirectUri = `${process.env['BACKEND_URL'] || 'http://localhost:4000'}/api/v1/auth/sso/callback`;

  const result = await ssoService.initiateLogin(
    companyId as string,
    provider as string,
    redirectUri,
  );

  // Bind state -> (companyId, provider, redirectUri) server-side in Redis (10 min TTL, single-use)
  await redis.set(
    `sso_state:${result.state}`,
    JSON.stringify({ companyId: String(companyId), provider: String(provider), redirectUri }),
    'EX',
    600,
  );

  res.cookie('sso_state', result.state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/api/v1/auth/sso',
  });

  res.json({ success: true, data: { authorizationUrl: result.authorizationUrl } });
}));

/**
 * GET /auth/sso/callback?code=...&state=...
 * Public — Called by the IdP after user authenticates.
 */
ssoRouter.get('/callback', asyncHandler(async (req: Request, res: Response) => {
  const { code, state, error, error_description } = req.query;

  if (error) {
    const frontendUrl = process.env['FRONTEND_URL'] || 'http://localhost:5173';
    res.redirect(`${frontendUrl}/login?sso_error=${encodeURIComponent((error_description as string) || (error as string))}`);
    return;
  }

  if (!code || !state || typeof state !== 'string') {
    res.status(400).json({ success: false, errors: [{ message: 'Missing code or state parameter' }] });
    return;
  }

  const savedState = req.cookies?.sso_state;
  res.clearCookie('sso_state', { path: '/api/v1/auth/sso' });

  const stateRedisKey = `sso_state:${state}`;
  const boundRaw = await redis.get(stateRedisKey);
  await redis.del(stateRedisKey).catch(() => {});

  if (!savedState || savedState !== state || !boundRaw) {
    res.status(400).json({ success: false, errors: [{ message: 'Invalid or expired SSO state — possible CSRF attack' }] });
    return;
  }

  let bound: { companyId: string; provider: string; redirectUri: string };
  try {
    bound = JSON.parse(boundRaw);
  } catch {
    res.status(400).json({ success: false, errors: [{ message: 'Corrupted SSO state' }] });
    return;
  }

  if (!bound.companyId || !bound.provider) {
    res.status(400).json({ success: false, errors: [{ message: 'Invalid SSO state binding' }] });
    return;
  }

  const result = await ssoService.handleCallback(
    bound.companyId,
    bound.provider,
    code as string,
    state,
    bound.redirectUri || `${process.env['BACKEND_URL'] || 'http://localhost:4000'}/api/v1/auth/sso/callback`,
    getContext(req),
  );

  res.cookie('refreshToken', result.tokens.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });

  const frontendUrl = process.env['FRONTEND_URL'] || 'http://localhost:5173';
  res.redirect(`${frontendUrl}/sso/complete#token=${result.tokens.accessToken}&new=${result.isNewUser}`);
}));

// ─── SSO Admin Config CRUD ─────────────────────

ssoRouter.get('/configs', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const configs = await ssoService.getConfigs(req.user!.companyId);
  res.json({ success: true, data: configs });
}));

ssoRouter.get('/configs/:id', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const config = await ssoService.getConfig(String(req.params.id), req.user!.companyId);
  res.json({ success: true, data: config });
}));

ssoRouter.post('/configs', adminOnly, validateRequest(createSsoConfigSchema), asyncHandler(async (req: Request, res: Response) => {
  const config = await ssoService.createConfig(req.user!.companyId, req.body);
  res.status(201).json({ success: true, data: config });
}));

ssoRouter.put('/configs/:id', adminOnly, validateRequest(updateSsoConfigSchema), asyncHandler(async (req: Request, res: Response) => {
  const config = await ssoService.updateConfig(String(req.params.id), req.user!.companyId, req.body);
  res.json({ success: true, data: config });
}));

ssoRouter.delete('/configs/:id', adminOnly, validateRequest(uuidParamSchema), asyncHandler(async (req: Request, res: Response) => {
  await ssoService.deleteConfig(String(req.params.id), req.user!.companyId);
  res.status(204).send();
}));

ssoRouter.patch('/configs/:id/toggle', adminOnly, validateRequest(toggleSsoConfigSchema), asyncHandler(async (req: Request, res: Response) => {
  const config = await ssoService.toggleConfig(String(req.params.id), req.user!.companyId, req.body.enabled);
  res.json({ success: true, data: config });
}));
