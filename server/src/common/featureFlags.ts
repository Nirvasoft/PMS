import type { Request, Response, NextFunction } from 'express';
import { prisma, getCurrentOrgId } from './database';

/**
 * Map of feature flag keys to their settings key in Company.settings JSON.
 * Used by the requireFeature middleware and PUT /company/settings permission checks.
 */
export type FeatureFlagKey =
  | 'maintenanceEnabled'
  | 'facilityEnabled'
  | 'inventoryEnabled'
  | 'housekeepingEnabled'
  | 'securityEnabled'
  | 'crmEnabled'
  | 'parkingEnabled'
  | 'workflowEnabled'
  | 'documentVaultEnabled'
  | 'notificationsAdminEnabled'
  | 'leasingEnabled'
  | 'mallModuleEnabled'
  | 'condoModuleEnabled';

export const FEATURE_FLAG_PERMISSION_PREFIXES: Record<FeatureFlagKey, readonly string[]> = {
  maintenanceEnabled: ['maintenance-'],
  facilityEnabled: ['facility-'],
  inventoryEnabled: ['inventory-'],
  housekeepingEnabled: ['housekeeping-'],
  securityEnabled: ['security-'],
  crmEnabled: ['crm-'],
  parkingEnabled: ['parking-'],
  workflowEnabled: ['workflows-'],
  documentVaultEnabled: ['documents.'],
  notificationsAdminEnabled: ['notifications.'],
  leasingEnabled: ['leases.'],
  mallModuleEnabled: ['mall-'],
  condoModuleEnabled: ['condo-'],
};

function isSuperAdminRole(roles: string[]): boolean {
  return roles.some((r) => r.toLowerCase().replace(/\s+/g, '_') === 'super_admin');
}

export function canUserManageFeatureFlag(
  flagKey: string,
  userRoles: string[],
  userPermissions: string[],
): boolean {
  if (isSuperAdminRole(userRoles)) return true;
  const prefixes = FEATURE_FLAG_PERMISSION_PREFIXES[flagKey as FeatureFlagKey];
  if (!prefixes) return true;
  return userPermissions.some((perm) => prefixes.some((prefix) => perm.startsWith(prefix)));
}

// Simple in-memory cache keyed by orgId + companyId so multi-DB tenants never collide
const flagCache = new Map<string, { settings: Record<string, unknown>; expiresAt: number }>();
const CACHE_TTL_MS = 30_000; // 30 seconds

function flagCacheKey(companyId: string): string {
  return `${getCurrentOrgId() || 'default'}:${companyId}`;
}

async function getCompanySettings(companyId: string): Promise<Record<string, unknown>> {
  const key = flagCacheKey(companyId);
  const cached = flagCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.settings;
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { settings: true },
  });

  const settings = (company?.settings ?? {}) as Record<string, unknown>;
  flagCache.set(key, { settings, expiresAt: Date.now() + CACHE_TTL_MS });
  return settings;
}

/**
 * Invalidate the feature flag cache for a company in the active database.
 * Call this when company settings are updated.
 */
export function invalidateFeatureFlagCache(companyId: string): void {
  flagCache.delete(flagCacheKey(companyId));
}

/**
 * Express middleware that checks if a feature flag is enabled for the user's company.
 * If the flag is not explicitly set, it defaults to enabled (true).
 * Returns 403 if the feature is disabled.
 *
 * Usage:
 *   router.use(requireFeature('parkingEnabled'));
 *   // or per-route:
 *   router.get('/', requireFeature('crmEnabled'), handler);
 */
export function requireFeature(flag: FeatureFlagKey) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyId = req.user?.companyId;
      if (!companyId) {
        next(); // Let auth middleware handle this
        return;
      }

      const settings = await getCompanySettings(companyId);
      const value = settings[flag];

      // Default to true (enabled) if not explicitly set
      const isEnabled = value === undefined || value === null ? true : Boolean(value);

      if (!isEnabled) {
        res.status(403).json({
          success: false,
          errors: [{ message: `This feature is disabled for your organization. Contact your administrator to enable it.` }],
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
