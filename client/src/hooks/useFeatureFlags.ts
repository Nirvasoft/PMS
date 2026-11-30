import { useGetCompanyQuery } from '../store/api/organizationApi';
import { isSuperAdminRole } from '../utils/permissions';

/**
 * All feature flags in the system.
 * Keys are stored in company.settings JSON field.
 * `permissionPrefixes` maps each flag to the module permissions required to view/manage it
 * (Super Admin always has access to all flags).
 */
export const FEATURE_FLAGS = {
  maintenanceEnabled:        { label: 'Maintenance Management',  desc: 'Enable tickets, PM schedules, SLA, and technician management',          module: 'maintenance',         permissionPrefixes: ['maintenance-'] },
  facilityEnabled:           { label: 'Facility Management',     desc: 'Enable asset registry, QR scanning, CAM costs, and utilities',          module: 'facility',            permissionPrefixes: ['facility-'] },
  inventoryEnabled:          { label: 'Inventory Management',    desc: 'Enable item catalog, stock levels, movements, and purchase requisitions', module: 'inventory',         permissionPrefixes: ['inventory-'] },
  housekeepingEnabled:       { label: 'Housekeeping',            desc: 'Enable zones, schedules, tasks, and inspections',                       module: 'housekeeping',        permissionPrefixes: ['housekeeping-'] },
  securityEnabled:           { label: 'Security Management',     desc: 'Enable incidents, patrol management, and access control',               module: 'security',            permissionPrefixes: ['security-'] },
  crmEnabled:                { label: 'CRM & Lead Management',   desc: 'Enable lead pipeline, campaigns, and sales tracking',                   module: 'crm',                 permissionPrefixes: ['crm-'] },
  parkingEnabled:            { label: 'Parking Management',      desc: 'Enable parking zones, slots, allocations and visitor passes',           module: 'parking',             permissionPrefixes: ['parking-'] },
  workflowEnabled:           { label: 'Workflow Engine',         desc: 'Enable approval workflows, task inbox, and visual designer',            module: 'workflow',            permissionPrefixes: ['workflows-'] },
  documentVaultEnabled:      { label: 'Document Vault',          desc: 'Enable centralized document storage and management',                    module: 'documents',           permissionPrefixes: ['documents.'] },
  notificationsAdminEnabled: { label: 'Notification Admin',      desc: 'Enable notification logs, templates, and admin tools',                  module: 'notifications_admin', permissionPrefixes: ['notifications.'] },
  leasingEnabled:            { label: 'Lease Management',        desc: 'Enable lease creation, tracking, and renewal workflows',                module: 'leases',              permissionPrefixes: ['leases.'] },
  mallModuleEnabled:         { label: 'Shopping Mall Module',    desc: 'Enable shop directory, GTO, CAM, events, and footfall',                 module: 'mall',                permissionPrefixes: ['mall-'] },
  condoModuleEnabled:        { label: 'Condo Module',            desc: 'Enable smart meters, funds, meetings/AGM, and by-laws',                 module: 'condo',               permissionPrefixes: ['condo-'] },
} as const;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

/**
 * Super Admin sees/manages all feature flags.
 * Other roles only see feature flags for modules they hold at least one permission in.
 */
export function canAccessFeatureFlag(
  flag: FeatureFlagKey,
  userRoles: string[],
  userPermissions: string[],
): boolean {
  if (isSuperAdminRole(userRoles)) return true;
  const prefixes = FEATURE_FLAGS[flag].permissionPrefixes;
  return userPermissions.some((perm) => prefixes.some((prefix) => perm.startsWith(prefix)));
}

/**
 * Hook to check if a feature flag is enabled.
 * Returns true if the flag is explicitly enabled OR if no value is set (defaults to enabled).
 * This means all modules are ON by default — admins opt-out by toggling flags off.
 */
export function useFeatureFlag(flag: FeatureFlagKey): boolean {
  const { data } = useGetCompanyQuery();
  const settings = (data?.data?.settings ?? {}) as Record<string, unknown>;

  // Default to true if the flag hasn't been explicitly set
  const value = settings[flag];
  return value === undefined || value === null ? true : Boolean(value);
}

/**
 * Hook to get all feature flag values at once.
 * Returns a record of flag key → boolean.
 */
export function useFeatureFlags(): Record<FeatureFlagKey, boolean> {
  const { data } = useGetCompanyQuery();
  const settings = (data?.data?.settings ?? {}) as Record<string, unknown>;

  const flags = {} as Record<FeatureFlagKey, boolean>;
  for (const key of Object.keys(FEATURE_FLAGS) as FeatureFlagKey[]) {
    const value = settings[key];
    flags[key] = value === undefined || value === null ? true : Boolean(value);
  }
  return flags;
}
