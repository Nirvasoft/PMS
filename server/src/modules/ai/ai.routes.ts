import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../../common/config';
import { AppError } from '../../common/errors';
import { asyncHandler, validateRequest } from '../../middleware';
import { requirePermission } from '../auth/guards/roleGuard';
import { permissionResolver } from '../users/helpers/permission-resolver';
import { aiAssistantService } from './ai.service';
import { aiConfigService } from './aiConfig.service';
import { AI_USE_PERMISSION, isSuperAdminRoles } from './pmsKnowledgeBase';

export const aiRouter = Router();

/** Allows only Super Admin or roles explicitly granted ai-assistant.use */
const requireAiFeatureAccess = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) throw AppError.tokenInvalid();
  if (isSuperAdminRoles(req.user.roles || [])) {
    next();
    return;
  }
  const perms = await permissionResolver.getEffectivePermissions(req.user.sub);
  if (!perms.includes(AI_USE_PERMISSION)) {
    throw AppError.forbidden('You do not have permission to access AI Assistant settings.');
  }
  next();
});

const aiRateLimiter = rateLimit({
  windowMs: config.ai.rateLimitWindowSec * 1000,
  max: config.ai.rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.sub || req.ip || 'anonymous',
  message: {
    success: false,
    errors: [{ code: 'RATE_LIMITED', message: 'Too many AI requests. Please wait a moment and try again.' }],
  },
});

const askAiSchema = z.object({
  body: z.object({
    message: z.string().trim().min(1, 'Please enter a question').max(1500),
    currentPath: z.string().max(300).optional(),
    propertyId: z.string().uuid().optional(),
    language: z.enum(['en', 'my', 'th']).optional(),
    history: z.array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(2000),
      }),
    ).max(10).optional(),
  }),
});

const updateAiConfigSchema = z.object({
  body: z.object({
    enabled: z.boolean().optional(),
    model: z.string().trim().min(1).max(100).optional(),
    geminiApiKey: z.string().trim().max(300).optional(),
    clearApiKey: z.boolean().optional(),
  }),
});

const testAiConfigSchema = z.object({
  body: z.object({
    geminiApiKey: z.string().trim().max(300).optional(),
    model: z.string().trim().min(1).max(100).optional(),
  }),
});

/** GET /api/v1/ai/config — returns sanitized per-company AI Assistant & Gemini API configuration */
aiRouter.get('/config', requirePermission('company.manage', 'company.read'), requireAiFeatureAccess, asyncHandler(async (req, res) => {
  const data = await aiConfigService.getAdminConfigView(req.user!.companyId);
  res.json({ success: true, data });
}));

/** PUT /api/v1/ai/config — updates per-company AI Assistant enabled state, model, and encrypted Gemini API key */
aiRouter.put('/config', requirePermission('company.manage'), requireAiFeatureAccess, validateRequest(updateAiConfigSchema), asyncHandler(async (req, res) => {
  const data = await aiConfigService.updateConfig(req.user!.companyId, req.user!.sub, {
    enabled: req.body.enabled,
    model: req.body.model,
    geminiApiKey: req.body.geminiApiKey,
    clearApiKey: req.body.clearApiKey,
  });
  res.json({ success: true, data });
}));

/** POST /api/v1/ai/config/test — tests live connectivity to Gemini using entered or configured key */
aiRouter.post('/config/test', requirePermission('company.manage'), requireAiFeatureAccess, validateRequest(testAiConfigSchema), asyncHandler(async (req, res) => {
  const data = await aiConfigService.testConnection(req.user!.companyId, {
    geminiApiKey: req.body.geminiApiKey,
    model: req.body.model,
  });
  res.json({ success: true, data });
}));

/** GET /api/v1/ai/context — returns AI enabled/usable status, active scope, and context-aware suggested questions */
aiRouter.get('/context', asyncHandler(async (req, res) => {
  const data = await aiAssistantService.getContext(
    req.user!,
    (req.query.path as string | undefined) || undefined,
    (req.query.language as string | undefined) || undefined,
    (req.query.propertyId as string | undefined) || undefined,
  );
  res.json({ success: true, data });
}));

/** POST /api/v1/ai/ask — answers user PMS workflow & live summary questions with Gemini (gated by company AI config) */
aiRouter.post('/ask', aiRateLimiter, validateRequest(askAiSchema), asyncHandler(async (req, res) => {
  const data = await aiAssistantService.ask(req.user!, {
    message: req.body.message,
    currentPath: req.body.currentPath,
    propertyId: req.body.propertyId,
    language: req.body.language,
    history: req.body.history,
  });
  res.json({ success: true, data });
}));
