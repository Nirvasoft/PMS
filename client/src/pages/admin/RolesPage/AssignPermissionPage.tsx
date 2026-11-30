import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpDown, MinusSquare, PlusSquare, List } from 'lucide-react';
import {
  useGetRolesQuery, useGetRoleQuery, useGetPermissionsQuery, useUpdateRoleMutation,
  type PermissionsByModule,
} from '../../../store/api/usersApi';
import { useGetPropertiesQuery } from '../../../store/api/propertiesApi';
import { useRefreshAuth } from '../../../hooks/useRefreshAuth';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import toast from 'react-hot-toast';

// Modules ordered to match the side menu's section/item order, top to bottom.
// Any module not listed here (e.g. newly added permissions) falls back to alphabetical
// order after all the known ones.
const MODULE_ORDER = [
  'dashboard',
  'users', 'roles', 'departments', 'positions',
  'company', 'ai-assistant', 'currency-rate', 'prefix-setup', 'properties', 'unit', 'floor', 'tenants', 'leases', 'general-import',
  'crm-leads', 'crm-campaigns',
  'parking-overview', 'parking-allocations', 'parking-visitors', 'parking-gate-logs', 'parking-vehicles',
  'billing-dashboard', 'billing-schedules', 'billing-invoices', 'charge-category', 'billing-charge-types', 'meter', 'billing-settings',
  'ar-receipts', 'ar-aging', 'ar-collections', 'ar-refunds', 'ar-statements', 'ar-credits',
  'ap-invoices', 'ap-vouchers', 'ap-expenses',
  'finance-coa', 'finance-departments', 'finance-cost-centers', 'finance-payment-methods', 'finance-journal', 'finance-fiscal-periods', 'finance-trial-balance', 'finance-detailed-trial', 'finance-pnl', 'finance-balance-sheet', 'finance-cash-flow', 'finance-budgets', 'finance-assets', 'finance-banking', 'finance-gateway',
  'workflows-tasks', 'workflows-engine',
  'maintenance-dashboard', 'maintenance-tickets', 'maintenance-technicians', 'maintenance-sla', 'maintenance-pm', 'maintenance-pm-calendar',
  'facility-assets', 'facility-cam', 'facility-schedule',
  'inventory-dashboard', 'inventory-items', 'inventory-stock', 'inventory-stores', 'inventory-movements', 'inventory-purchase-req',
  'housekeeping-dashboard', 'housekeeping-tasks', 'housekeeping-schedules', 'housekeeping-zones', 'housekeeping-inspections',
  'security-dashboard', 'security-incidents', 'security-patrol', 'security-patrol-schedules', 'security-patrol-scan', 'security-access-events', 'security-blacklist',
  'documents',
  'notifications',
  'mall-dashboard', 'mall-shops', 'mall-gto', 'mall-cam', 'mall-events', 'mall-footfall', 'mall-pos',
  'community-admin', 'community-quick-actions', 'community-analytics', 'community-access-cards', 'community-branding',
  'condo-meters', 'condo-funds', 'condo-meetings', 'condo-bylaws',
  'portal',
  'reports-executive', 'reports-bi', 'reports-anomalies',
  'reports-invoices', 'reports-leases', 'reports-tenants', 'reports-units', 'reports-meter-records',
  'developer-integrations', 'developer-webhooks', 'developer-api-keys', 'developer-bms', 'developer-cron-jobs',
  'settings-security', 'settings-notifications', 'settings-profile',
];

function sortByMenuOrder(modules: string[]): string[] {
  return [...modules].sort((a, b) => {
    const ia = MODULE_ORDER.indexOf(a);
    const ib = MODULE_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

// Side menu section ("menu") each module ("sub menu") belongs to. Modules with no entry
// (e.g. 'dashboard', which sits directly under the side menu with no section) render
// standalone, same as in the side menu.
const MODULE_SECTIONS: Record<string, string> = {
  users: 'Administration', roles: 'Administration', departments: 'Administration', positions: 'Administration',
  company: 'Organization', 'ai-assistant': 'Organization', 'currency-rate': 'Organization', 'prefix-setup': 'Organization', properties: 'Organization', floor: 'Organization', unit: 'Organization', tenants: 'Organization', leases: 'Organization', 'general-import': 'Organization',
  'crm-leads': 'CRM', 'crm-campaigns': 'CRM',
  'parking-overview': 'Parking', 'parking-allocations': 'Parking', 'parking-visitors': 'Parking', 'parking-gate-logs': 'Parking', 'parking-vehicles': 'Parking',
  'billing-dashboard': 'Billing', 'billing-schedules': 'Billing', 'billing-invoices': 'Billing', 'charge-category': 'Billing', 'billing-charge-types': 'Billing', meter: 'Billing', 'billing-settings': 'Billing',
  'ar-receipts': 'Accounts Receivable', 'ar-aging': 'Accounts Receivable', 'ar-collections': 'Accounts Receivable', 'ar-refunds': 'Accounts Receivable', 'ar-statements': 'Accounts Receivable', 'ar-credits': 'Accounts Receivable',
  'ap-invoices': 'Accounts Payable', 'ap-vouchers': 'Accounts Payable', 'ap-expenses': 'Accounts Payable',
  'finance-coa': 'Finance', 'finance-departments': 'Finance', 'finance-cost-centers': 'Finance', 'finance-payment-methods': 'Finance', 'finance-journal': 'Finance', 'finance-fiscal-periods': 'Finance', 'finance-trial-balance': 'Finance', 'finance-detailed-trial': 'Finance', 'finance-pnl': 'Finance', 'finance-balance-sheet': 'Finance', 'finance-cash-flow': 'Finance', 'finance-budgets': 'Finance', 'finance-assets': 'Finance', 'finance-banking': 'Finance', 'finance-gateway': 'Finance',
  'workflows-tasks': 'Workflows', 'workflows-engine': 'Workflows',
  'maintenance-dashboard': 'Maintenance', 'maintenance-tickets': 'Maintenance', 'maintenance-technicians': 'Maintenance', 'maintenance-sla': 'Maintenance', 'maintenance-pm': 'Maintenance', 'maintenance-pm-calendar': 'Maintenance',
  'facility-assets': 'Facility', 'facility-cam': 'Facility', 'facility-schedule': 'Facility',
  'inventory-dashboard': 'Inventory', 'inventory-items': 'Inventory', 'inventory-stock': 'Inventory', 'inventory-stores': 'Inventory', 'inventory-movements': 'Inventory', 'inventory-purchase-req': 'Inventory',
  'housekeeping-dashboard': 'Housekeeping', 'housekeeping-tasks': 'Housekeeping', 'housekeeping-schedules': 'Housekeeping', 'housekeeping-zones': 'Housekeeping', 'housekeeping-inspections': 'Housekeeping',
  'security-dashboard': 'Security', 'security-incidents': 'Security', 'security-patrol': 'Security', 'security-patrol-schedules': 'Security', 'security-patrol-scan': 'Security', 'security-access-events': 'Security', 'security-blacklist': 'Security',
  documents: 'Documents',
  notifications: 'Notifications',
  'mall-dashboard': 'Shopping Mall', 'mall-shops': 'Shopping Mall', 'mall-gto': 'Shopping Mall', 'mall-cam': 'Shopping Mall', 'mall-events': 'Shopping Mall', 'mall-footfall': 'Shopping Mall', 'mall-pos': 'Shopping Mall',
  'community-admin': 'Community', 'community-quick-actions': 'Community', 'community-analytics': 'Community', 'community-access-cards': 'Community', 'community-branding': 'Community',
  'condo-meters': 'Condo', 'condo-funds': 'Condo', 'condo-meetings': 'Condo', 'condo-bylaws': 'Condo',
  portal: 'Tenant Portal',
  'reports-executive': 'Analytics', 'reports-bi': 'Analytics', 'reports-anomalies': 'Analytics',
  'reports-invoices': 'Reports', 'reports-leases': 'Reports', 'reports-tenants': 'Reports', 'reports-units': 'Reports', 'reports-meter-records': 'Reports',
  'developer-integrations': 'Developer', 'developer-webhooks': 'Developer', 'developer-api-keys': 'Developer', 'developer-bms': 'Developer', 'developer-cron-jobs': 'Developer',
  'settings-security': 'Settings', 'settings-notifications': 'Settings', 'settings-profile': 'Settings',
};

// Physical containment hierarchy — a Property has Units and Floors, both configured from
// tabs on a single property's detail page — so Unit and Floor render nested under
// Properties instead of as flat siblings within Organization.
const NESTED_MODULES: Record<string, string[]> = {
  properties: ['unit', 'floor'],
};
const CHILD_MODULES = new Set(Object.values(NESTED_MODULES).flat());
const CHILD_TO_PARENT: Record<string, string> = Object.fromEntries(
  Object.entries(NESTED_MODULES).flatMap(([parent, children]) => children.map((child) => [child, parent])),
);

// Display name for a module row — falls back to the raw module code (title-cased by CSS)
// when a module's slug doesn't already read naturally, e.g. a hyphenated sub-menu module
// that should show the same label as its side-menu link ("crm-leads" -> "Lead Pipeline").
const MODULE_LABELS: Record<string, string> = {
  'dashboard': 'Dashboard',
  users: 'Users',
  roles: 'Roles & Permissions',
  departments: 'Divisions',
  positions: 'Positions',
  company: 'Company',
  'ai-assistant': 'AI Assistant',
  'currency-rate': 'Currency Setup',
  'prefix-setup': 'Prefix Setup',
  properties: 'Properties',
  floor: 'Floor Setup',
  unit: 'Unit',
  tenants: 'Tenants',
  leases: 'Leases',
  'general-import': 'General Import',
  'crm-leads': 'Lead Pipeline',
  'crm-campaigns': 'Campaigns',
  'parking-overview': 'Parking Overview',
  'parking-allocations': 'Allocations',
  'parking-visitors': 'Visitor Parking',
  'parking-gate-logs': 'Gate Logs',
  'parking-vehicles': 'Vehicle Registry',
  'billing-dashboard': 'Dashboard',
  'billing-schedules': 'Schedules',
  'billing-invoices': 'Invoices',
  'charge-category': 'Charge Categories',
  'billing-charge-types': 'Charge Types',
  meter: 'Meter Setup',
  'billing-settings': 'Settings',
  'ar-receipts': 'Receipts',
  'ar-aging': 'Aging Report',
  'ar-collections': 'Collections',
  'ar-refunds': 'Refunds',
  'ar-statements': 'Statements',
  'ar-credits': 'Tenant Credits',
  'ap-invoices': 'AP Invoices',
  'ap-vouchers': 'Payment Vouchers',
  'ap-expenses': 'Expenses',
  'finance-coa': 'Chart of Accounts',
  'finance-departments': 'Department',
  'finance-cost-centers': 'Cost Centers',
  'finance-payment-methods': 'Payment Method Setup',
  'finance-journal': 'Journal Entries',
  'finance-fiscal-periods': 'Fiscal Periods',
  'finance-trial-balance': 'Trial Balance',
  'finance-detailed-trial': 'Detailed Trial',
  'finance-pnl': 'Profit & Loss',
  'finance-balance-sheet': 'Balance Sheet',
  'finance-cash-flow': 'Cash Flow',
  'finance-budgets': 'Budgets',
  'finance-assets': 'Fixed Assets',
  'finance-banking': 'Banking',
  'finance-gateway': 'Gateway Payments',
  'workflows-tasks': 'My Tasks',
  'workflows-engine': 'Workflow Engine',
  'maintenance-dashboard': 'Dashboard',
  'maintenance-tickets': 'Tickets',
  'maintenance-technicians': 'Technician Schedule',
  'maintenance-sla': 'SLA Configuration',
  'maintenance-pm': 'PM Schedules',
  'maintenance-pm-calendar': 'PM Calendar',
  'facility-assets': 'Asset Registry',
  'facility-cam': 'CAM Costs',
  'facility-schedule': 'Booking Schedule',
  'inventory-dashboard': 'Dashboard',
  'inventory-items': 'Item Catalog',
  'inventory-stock': 'Stock Levels',
  'inventory-stores': 'Stores',
  'inventory-movements': 'Movements',
  'inventory-purchase-req': 'Purchase Requisitions',
  'housekeeping-dashboard': 'Dashboard',
  'housekeeping-tasks': 'Tasks',
  'housekeeping-schedules': 'Schedules',
  'housekeeping-zones': 'Zones',
  'housekeeping-inspections': 'Inspections',
  'security-dashboard': 'Dashboard',
  'security-incidents': 'Incidents',
  'security-patrol': 'Patrol Logs',
  'security-patrol-schedules': 'Patrol Schedules',
  'security-patrol-scan': 'Patrol Scan',
  'security-access-events': 'Access Events',
  'security-blacklist': 'Visitor Blacklist',
  documents: 'Document Vault',
  notifications: 'Notifications',
  'mall-dashboard': 'Mall Dashboard',
  'mall-shops': 'Shop Directory',
  'mall-gto': 'GTO Management',
  'mall-cam': 'CAM Management',
  'mall-events': 'Events',
  'mall-footfall': 'Footfall Analytics',
  'mall-pos': 'POS Integration',
  'community-admin': 'Community Admin',
  'community-quick-actions': 'Portal Quick Actions',
  'community-analytics': 'Portal Analytics',
  'community-access-cards': 'Access Cards',
  'community-branding': 'Portal Branding',
  'condo-meters': 'Smart Meters',
  'condo-funds': 'Funds',
  'condo-meetings': 'Meetings (AGM)',
  'condo-bylaws': 'By-Laws',
  portal: 'Portal Dashboard',
  'reports-executive': 'Executive Dashboard',
  'reports-bi': 'BI Reports',
  'reports-anomalies': 'Anomaly Dashboard',
  'reports-invoices': 'Invoice Report',
  'reports-leases': 'Lease Report',
  'reports-tenants': 'Tenant Report',
  'reports-units': 'Unit Report',
  'reports-meter-records': 'Meter Record Report',
  'developer-integrations': 'Integrations',
  'developer-webhooks': 'Webhooks',
  'developer-api-keys': 'API Keys',
  'developer-bms': 'BMS Devices',
  'developer-cron-jobs': 'Cron Jobs',
  'settings-security': 'Security',
  'settings-notifications': 'Notification Prefs',
  'settings-profile': 'My Profile',
};
function moduleLabel(module: string): string {
  return MODULE_LABELS[module] ?? module;
}

// Checking any permission on a child module (unit) implies the role needs visibility
// into its parent's context, so auto-check the parent's "view" permission — cascading
// upward (unit -> floor -> properties). One-way only: unchecking never cascades back down.
function withParentViewCascade(perms: Set<string>, permsByModule: PermissionsByModule): Set<string> {
  const next = new Set(perms);
  for (const module of Object.keys(permsByModule)) {
    if (!(permsByModule[module] ?? []).some((p) => next.has(p.code))) continue;
    let parent = CHILD_TO_PARENT[module];
    while (parent) {
      const viewPerm = permsByModule[parent]?.find((p) => p.action === 'read');
      if (viewPerm) next.add(viewPerm.code);
      parent = CHILD_TO_PARENT[parent];
    }
  }
  return next;
}

type ModuleBlock =
  | { type: 'standalone'; module: string }
  | { type: 'section'; label: string; modules: string[] };

function blockKey(block: ModuleBlock): string {
  return block.type === 'standalone' ? block.module : block.label;
}

// Walks the (already menu-ordered) module list and groups consecutive modules that
// belong to the same side-menu section into one collapsible block.
function groupModulesBySection(modules: string[]): ModuleBlock[] {
  const blocks: ModuleBlock[] = [];
  for (const module of modules) {
    const section = MODULE_SECTIONS[module];
    if (!section) {
      blocks.push({ type: 'standalone', module });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.type === 'section' && last.label === section) {
      last.modules.push(module);
    } else {
      blocks.push({ type: 'section', label: section, modules: [module] });
    }
  }
  return blocks;
}

type SortMode = 'menu' | 'az' | 'group';

function sortModulesAlphabetically(modules: string[]): string[] {
  return [...modules].sort((a, b) => moduleLabel(a).localeCompare(moduleLabel(b)));
}

// Same section grouping as groupModulesBySection, but merges a section's modules
// wherever they appear (not just when contiguous) and orders both the group tabs
// and the modules within each group alphabetically instead of by menu position.
function groupModulesByGroupName(modules: string[]): ModuleBlock[] {
  const sectionMap = new Map<string, string[]>();
  const blocks: ModuleBlock[] = [];
  for (const module of modules) {
    const section = MODULE_SECTIONS[module];
    if (!section) {
      blocks.push({ type: 'standalone', module });
      continue;
    }
    if (!sectionMap.has(section)) sectionMap.set(section, []);
    sectionMap.get(section)!.push(module);
  }
  for (const [label, sectionModules] of sectionMap) {
    blocks.push({ type: 'section', label, modules: sortModulesAlphabetically(sectionModules) });
  }
  return blocks.sort((a, b) => {
    const labelA = a.type === 'standalone' ? moduleLabel(a.module) : a.label;
    const labelB = b.type === 'standalone' ? moduleLabel(b.module) : b.label;
    return labelA.localeCompare(labelB);
  });
}

// Curated top-level categories for "Sort by Group" — clusters the menu sections (plus
// the standalone Dashboard tab and the special Active Property tab) into broader business
// areas. Keys reference a section label (as produced by groupModulesByGroupName), a
// standalone module name, or the literal 'active-property'.
const SUPER_GROUPS: { label: string; keys: string[] }[] = [
  { label: 'Finance & Accounting', keys: ['Finance', 'Billing', 'Accounts Receivable', 'Accounts Payable'] },
  { label: 'Property & Operations', keys: ['active-property', 'Condo', 'Facility', 'Maintenance', 'Housekeeping', 'Inventory', 'Parking', 'Shopping Mall'] },
  { label: 'Administration & Management', keys: ['Administration', 'Organization', 'CRM', 'dashboard'] },
  { label: 'Resident & Community', keys: ['Tenant Portal', 'Community'] },
  { label: 'Security & Compliance', keys: ['Security', 'Documents'] },
  { label: 'System, Tools & Analytics', keys: ['Analytics', 'Reports', 'Workflows', 'Notifications', 'Developer', 'Settings'] },
];

type TabEntry = 'active-property' | ModuleBlock;
type SuperGroupCluster = { label: string; entries: TabEntry[] };

// Arranges the Active Property tab and every block into the curated SUPER_GROUPS clusters.
// Anything not covered by the curated list (e.g. a newly added section with no mapping yet)
// still needs a home, so it lands in a catch-all "Other" cluster instead of disappearing.
function buildSuperGroupClusters(blocks: ModuleBlock[]): SuperGroupCluster[] {
  const byKey = new Map(blocks.map((b) => [blockKey(b), b]));
  const used = new Set<string>();
  const clusters = SUPER_GROUPS.map(({ label, keys }) => {
    const entries: TabEntry[] = [];
    for (const key of keys) {
      if (key === 'active-property') {
        entries.push('active-property');
        used.add(key);
        continue;
      }
      const block = byKey.get(key);
      if (block) {
        entries.push(block);
        used.add(key);
      }
    }
    return { label, entries };
  }).filter((cluster) => cluster.entries.length > 0);

  const leftover = blocks.filter((b) => !used.has(blockKey(b)));
  if (leftover.length > 0) {
    clusters.push({ label: 'Other', entries: leftover });
  }
  return clusters;
}

// "leases.create" (module "leases") -> "Create"; "users.manage-roles" -> "Manage roles".
// "read" actions display as "view" (e.g. "billing.read" -> "View").
function permissionLabel(code: string, module: string): string {
  const suffix = code.startsWith(`${module}.`) ? code.slice(module.length + 1) : code;
  const display = (suffix === 'read' ? 'view' : suffix).replace(/-/g, ' ');
  return display.charAt(0).toUpperCase() + display.slice(1);
}

type Permission = { code: string; name: string; action: string; description: string | null };

function sortPermsAlphabetically(perms: Permission[], module: string): Permission[] {
  return [...perms].sort((a, b) => permissionLabel(a.code, module).localeCompare(permissionLabel(b.code, module)));
}

export default function AssignPermissionPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const refreshAuth = useRefreshAuth();
  const { data: rolesData } = useGetRolesQuery({ includePermissions: false });
  const { data: permsData } = useGetPermissionsQuery();
  const [updateRole, { isLoading: saving }] = useUpdateRoleMutation();

  const [roleId] = useState(() => searchParams.get('roleId') ?? '');
  const [selectedPerms, setSelectedPerms] = useState<Set<string>>(new Set());
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<Set<string>>(new Set());
  const [selectedFloorNumbers, setSelectedFloorNumbers] = useState<Set<number>>(new Set());
  const [initializedFor, setInitializedFor] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>('active-property');
  const [sortMode, setSortMode] = useState<SortMode>('group');
  const [activeSuperGroup, setActiveSuperGroup] = useState<string | null>(null);
  const [floorModalOpen, setFloorModalOpen] = useState(false);
  // Tracks which modules have their permission list expanded. Empty by default = all collapsed.
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set());
  const toggleModuleCollapse = (module: string) => {
    setExpandedModules((prev) => {
      const next = new Set(prev);
      if (next.has(module)) next.delete(module); else next.add(module);
      return next;
    });
  };
  // Auto-expand a module (e.g. when a perm inside it becomes checked).
  const autoExpandModules = (modulesToExpand: string[]) => {
    setExpandedModules((prev) => {
      if (modulesToExpand.every((m) => prev.has(m))) return prev;
      return new Set([...prev, ...modulesToExpand]);
    });
  };
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 200 });
  const properties = propertiesData?.data ?? [];

  // System roles are shown in view-only mode; non-system roles can be edited.
  const allRoles = rolesData?.data ?? [];
  const selectedRoleData = allRoles.find((r) => r.id === roleId);
  const isViewOnly = selectedRoleData?.isSystem ?? false;

  const permsByModule: PermissionsByModule = permsData?.data ?? {};
  const modules = sortByMenuOrder(Object.keys(permsByModule).filter((m) => permsByModule[m]?.length > 0));
  // "az" and "group" both alphabetize the tabs and the modules within them — "az" additionally
  // alphabetizes the permission items inside each module (see modulePerms below).
  const blocks = sortMode === 'menu' ? groupModulesBySection(modules) : groupModulesByGroupName(modules);
  const allCodes = modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []);
  const modulePerms = (module: string) => {
    const perms = permsByModule[module] ?? [];
    return sortMode === 'az' ? sortPermsAlphabetically(perms, module) : perms;
  };

  const { data: roleDetail } = useGetRoleQuery(roleId, { skip: !roleId });

  // Pre-tag whatever the selected role already has, once per role selection.
  // If the role has no property scoping yet, default to the first property — at least
  // one must always stay checked, so wait for properties to load before initializing.
  if (roleId && roleDetail && initializedFor !== roleId) {
    if (isViewOnly) {
      // System role: show all permissions checked but disabled — expand all modules
      setSelectedPerms(new Set(allCodes));
      setSelectedPropertyIds(new Set(properties.map((p) => p.id)));
      setSelectedFloorNumbers(new Set());
      setExpandedModules(new Set(modules));
      setInitializedFor(roleId);
    } else {
      const existingPropertyIds = roleDetail.data.propertyIds ?? [];
      if (existingPropertyIds.length > 0 || propertiesData) {
        const checkedPerms = new Set(roleDetail.data.permissions?.map((p) => p.code) ?? []);
        setSelectedPerms(checkedPerms);
        setSelectedPropertyIds(new Set(
          existingPropertyIds.length > 0 ? existingPropertyIds : (properties[0] ? [properties[0].id] : [])
        ));
        setSelectedFloorNumbers(new Set(roleDetail.data.floorNumbers ?? []));
        // Auto-expand modules that already have at least one checked permission.
        const modulesWithPerms = modules.filter((m) =>
          (permsByModule[m] ?? []).some((p) => checkedPerms.has(p.code))
        );
        setExpandedModules(new Set(modulesWithPerms));
        setInitializedFor(roleId);
      }
    }
  }

  const toggleProperty = (id: string) => {
    // At least one active property must stay checked — unchecking the last one is a no-op.
    if (selectedPropertyIds.has(id) && selectedPropertyIds.size === 1) {
      toast.error('At least one active property must stay checked');
      return;
    }
    const next = new Set(selectedPropertyIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelectedPropertyIds(next);
  };

  // Floor numbers are capped by the checked active properties' own floor counts —
  // the highest "total floors" among them, so no floor beyond what any scoped property has.
  const maxFloorNumber = Math.max(
    0,
    ...properties.filter((p) => selectedPropertyIds.has(p.id)).map((p) => p.totalFloors || 0),
  );
  const floorOptions = Array.from({ length: maxFloorNumber }, (_, i) => i + 1);
  const allFloorsChecked = floorOptions.length > 0 && floorOptions.every((n) => selectedFloorNumbers.has(n));

  // Drop any checked floor number that no longer fits once the active property selection
  // shrinks the floor count (e.g. switching from a 28-floor property to a 25-floor one).
  useEffect(() => {
    setSelectedFloorNumbers((prev) => {
      const pruned = new Set([...prev].filter((n) => n <= maxFloorNumber));
      return pruned.size === prev.size ? prev : pruned;
    });
  }, [maxFloorNumber]);

  const toggleFloor = (n: number) => {
    const next = new Set(selectedFloorNumbers);
    if (next.has(n)) next.delete(n); else next.add(n);
    setSelectedFloorNumbers(next);
  };

  const toggleAllFloors = () => {
    setSelectedFloorNumbers(allFloorsChecked ? new Set() : new Set(floorOptions));
  };

  // module is the key of the module this perm belongs to (used for auto-expand).
  const togglePerm = (code: string, module: string) => {
    const next = new Set(selectedPerms);
    const adding = !next.has(code);
    if (adding) next.add(code); else next.delete(code);
    const cascaded = withParentViewCascade(next, permsByModule);
    setSelectedPerms(cascaded);
    if (adding) {
      // Expand this module and any parents that got auto-cascade-checked.
      const toExpand = [module];
      let parent = CHILD_TO_PARENT[module];
      while (parent) { toExpand.push(parent); parent = CHILD_TO_PARENT[parent]; }
      autoExpandModules(toExpand);
    }
  };

  const toggleModuleAll = (module: string) => {
    const codes = (permsByModule[module] ?? []).map((p) => p.code);
    const allSelected = codes.length > 0 && codes.every((c) => selectedPerms.has(c));
    const next = new Set(selectedPerms);
    codes.forEach((c) => allSelected ? next.delete(c) : next.add(c));
    setSelectedPerms(allSelected ? next : withParentViewCascade(next, permsByModule));
    if (!allSelected) autoExpandModules([module]);
  };

  const toggleSectionAll = (sectionModules: string[]) => {
    const codes = sectionModules.flatMap((m) => (permsByModule[m] ?? []).map((p) => p.code));
    const allSelected = codes.length > 0 && codes.every((c) => selectedPerms.has(c));
    const next = new Set(selectedPerms);
    codes.forEach((c) => allSelected ? next.delete(c) : next.add(c));
    setSelectedPerms(allSelected ? next : withParentViewCascade(next, permsByModule));
    if (!allSelected) autoExpandModules(sectionModules);
  };

  const allPermsChecked = allCodes.length > 0 && allCodes.every((c) => selectedPerms.has(c));
  const somePermsChecked = selectedPerms.size > 0 && !allPermsChecked;

  const toggleAllPerms = () => {
    setSelectedPerms(allPermsChecked ? new Set() : new Set(allCodes));
    if (!allPermsChecked) setExpandedModules(new Set(modules));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleId) return;
    if (selectedPerms.size < 2) {
      toast.error('Select at least two permissions before assigning');
      return;
    }
    if (properties.length > 0 && selectedPropertyIds.size === 0) {
      toast.error('Select at least one active property before assigning');
      return;
    }
    try {
      // Drop any selected floor number that no longer fits the checked properties' floor counts.
      const floorNumbers = Array.from(selectedFloorNumbers).filter((n) => n <= maxFloorNumber);
      await updateRole({
        id: roleId,
        data: { permissionCodes: Array.from(selectedPerms), propertyIds: Array.from(selectedPropertyIds), floorNumbers },
      }).unwrap();
      toast.success('Permissions assigned');
      await refreshAuth();
      navigate('/admin/roles');
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] } };
      toast.error(apiErr.data?.errors?.[0]?.message || 'Failed to assign permissions');
    }
  };


  return (
    <div className="page-content">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>{isViewOnly ? 'View Permissions' : 'Assign Permission'}</h1>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          onClick={() => navigate('/admin/roles')}
        >
          <List size={14} /> List
        </button>
      </div>

      <form onSubmit={handleSubmit} className="detail-form">
        <div className="form-group">
          <label>Role</label>
          <div className="input-full" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg-secondary, #f5f5f5)', borderRadius: 6, border: '1px solid var(--border)' }}>
            <span style={{ fontWeight: 600 }}>{selectedRoleData?.name ?? '—'}</span>
            {isViewOnly && <span className="role-chip system">System</span>}
          </div>
        </div>

        {roleId && (() => {
          // Build the tab list: Active Property first, then blocks — except in "group" sort
          // mode, where Active Property and every block are clustered into curated super-groups,
          // picked via a top-level super-group tab and shown one cluster at a time.
          type TabKey = 'active-property' | string;
          const groupClusters = sortMode === 'group' ? buildSuperGroupClusters(blocks) : null;
          const safeSuperGroup = groupClusters
            ? (groupClusters.find((c) => c.label === activeSuperGroup) ?? groupClusters[0])
            : null;
          const allTabKeys: TabKey[] = safeSuperGroup
            ? safeSuperGroup.entries.map((e) => e === 'active-property' ? e : blockKey(e))
            : ['active-property', ...blocks.map((b) => blockKey(b))];
          const safeActiveTab = allTabKeys.includes(activeTab) ? activeTab : allTabKeys[0];

          const renderTabContent = () => {
            // In view-only mode all properties are always shown as checked
            const effectivePropertyIds = isViewOnly
              ? new Set(properties.map((p) => p.id))
              : selectedPropertyIds;

            if (safeActiveTab === 'active-property') {
              return (
                <>
                  <div className="perm-tabs-header">
                    <input type="checkbox" checked readOnly title="Active Property is always enabled" disabled={isViewOnly} />
                    <h4>Active Property</h4>
                    <span className="text-muted text-small">{effectivePropertyIds.size}/{properties.length}</span>
                  </div>
                  <div className="perm-actions" style={{ paddingLeft: 0 }}>
                    {properties.map((p) => (
                      <label key={p.id} className={`perm-item ${effectivePropertyIds.has(p.id) ? 'selected' : ''}`}>
                        <input type="checkbox" checked={effectivePropertyIds.has(p.id)} onChange={() => toggleProperty(p.id)} disabled={isViewOnly} />
                        <span style={{ textTransform: 'none' }}>{p.name}</span>
                      </label>
                    ))}
                    {properties.length === 0 && <span className="text-muted text-small">No properties created yet</span>}
                  </div>
                </>
              );
            }

            const block = blocks.find((b) => (b.type === 'standalone' ? b.module : b.label) === safeActiveTab);
            if (!block) return null;

            if (block.type === 'standalone') {
              const perms = modulePerms(block.module);
              const selectedCount = perms.filter((p) => selectedPerms.has(p.code)).length;
              const allChecked = perms.length > 0 && selectedCount === perms.length;
              const someChecked = selectedCount > 0 && !allChecked;
              return (
                <>
                  <div className="perm-tabs-header">
                    <input
                      type="checkbox" checked={allChecked}
                      ref={(el) => { if (el) el.indeterminate = someChecked; }}
                      onChange={() => toggleModuleAll(block.module)}
                      disabled={isViewOnly}
                    />
                    <h4>{moduleLabel(block.module)}</h4>
                    <span className="text-muted text-small">{selectedCount}/{perms.length}</span>
                  </div>
                  <div className="perm-tree-list" style={{ marginLeft: 0, paddingLeft: 0, borderLeft: 'none' }}>
                    {perms.map((p) => (
                      <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                        <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, block.module)} disabled={isViewOnly} />
                        <span>{permissionLabel(p.code, block.module)}</span>
                      </label>
                    ))}
                  </div>
                </>
              );
            }

            // Section block
            const sectionCodes = block.modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []);
            const selectedCount = sectionCodes.filter((c) => selectedPerms.has(c)).length;
            const sectionAllChecked = sectionCodes.length > 0 && selectedCount === sectionCodes.length;
            const sectionSomeChecked = selectedCount > 0 && !sectionAllChecked;
            return (
              <>
                <div className="perm-tabs-header">
                  <input
                    type="checkbox" checked={sectionAllChecked}
                    ref={(el) => { if (el) el.indeterminate = sectionSomeChecked; }}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSectionAll(block.modules)}
                    disabled={isViewOnly}
                  />
                  <h4>{block.label}</h4>
                  <span className="text-muted text-small">{selectedCount}/{sectionCodes.length}</span>
                </div>
                {block.modules.length === 1 && !NESTED_MODULES[block.modules[0]] ? (
                  <div className="perm-tree-list" style={{ marginLeft: 0, paddingLeft: 0, borderLeft: 'none' }}>
                    {modulePerms(block.modules[0]).map((p) => (
                      <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                        <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, block.modules[0])} disabled={isViewOnly} />
                        <span>{permissionLabel(p.code, block.modules[0])}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="perm-module-grid">
                    {block.modules.filter((m) => !CHILD_MODULES.has(m)).map((module) => {
                      const perms = modulePerms(module);
                      const mSelectedCount = perms.filter((p) => selectedPerms.has(p.code)).length;
                      const mAllChecked = perms.length > 0 && mSelectedCount === perms.length;
                      const mSomeChecked = mSelectedCount > 0 && !mAllChecked;
                      const childModules = (NESTED_MODULES[module] ?? []).filter((m) => permsByModule[m]?.length > 0);
                      return (
                        <div key={module} className="perm-tag-group">
                          <div className="perm-module-header" style={{ cursor: 'pointer' }} onClick={() => toggleModuleCollapse(module)}>
                            <span className="perm-collapse-btn">
                              {expandedModules.has(module) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                            </span>
                            <span className="perm-h-line" aria-hidden="true" />
                            <input type="checkbox" checked={mAllChecked}
                              ref={(el) => { if (el) el.indeterminate = mSomeChecked; }}
                              onChange={() => toggleModuleAll(module)}
                              onClick={(e) => e.stopPropagation()}
                              disabled={isViewOnly}
                            />
                            <span className="perm-module-name">
                              {moduleLabel(module)}
                              {module === 'unit' && !isViewOnly && (
                                <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }}
                                  onClick={(e) => { e.stopPropagation(); setFloorModalOpen(true); }}>
                                  All Floor{selectedFloorNumbers.size > 0 ? ` (${selectedFloorNumbers.size})` : ''}
                                </button>
                              )}
                            </span>
                            <span className="text-muted text-small">{mSelectedCount}/{perms.length}</span>
                          </div>
                          {expandedModules.has(module) && (
                            <div className="perm-tree-list">
                              {perms.map((p) => (
                                <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                                  <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, module)} disabled={isViewOnly} />
                                  <span>{permissionLabel(p.code, module)}</span>
                                </label>
                              ))}
                            </div>
                          )}
                          {childModules.length > 0 && (
                            <div className="perm-submodule-list">
                              {childModules.map((child) => {
                                const childPerms = modulePerms(child);
                                const cSelectedCount = childPerms.filter((p) => selectedPerms.has(p.code)).length;
                                const cAllChecked = childPerms.length > 0 && cSelectedCount === childPerms.length;
                                const cSomeChecked = cSelectedCount > 0 && !cAllChecked;
                                return (
                                  <div key={child} className="perm-submodule-entry">
                                    <div className="perm-tag-group">
                                      <div className="perm-module-header" style={{ cursor: 'pointer' }} onClick={() => toggleModuleCollapse(child)}>
                                        <span className="perm-collapse-btn">
                                          {expandedModules.has(child) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                                        </span>
                                        <span className="perm-h-line" aria-hidden="true" />
                                        <input type="checkbox" checked={cAllChecked}
                                          ref={(el) => { if (el) el.indeterminate = cSomeChecked; }}
                                          onChange={() => toggleModuleAll(child)}
                                          onClick={(e) => e.stopPropagation()}
                                          disabled={isViewOnly}
                                        />
                                        <span className="perm-module-name">
                                          {moduleLabel(child)}
                                          {child === 'unit' && !isViewOnly && (
                                            <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }}
                                              onClick={(e) => { e.stopPropagation(); setFloorModalOpen(true); }}>
                                              All Floor{selectedFloorNumbers.size > 0 ? ` (${selectedFloorNumbers.size})` : ''}
                                            </button>
                                          )}
                                        </span>
                                        <span className="text-muted text-small">{cSelectedCount}/{childPerms.length}</span>
                                      </div>
                                      {expandedModules.has(child) && (
                                        <div className="perm-tree-list">
                                          {childPerms.map((p) => (
                                            <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                                              <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, child)} disabled={isViewOnly} />
                                              <span>{permissionLabel(p.code, child)}</span>
                                            </label>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          };

          const renderActivePropertyButton = () => (
            <button
              key="active-property"
              type="button"
              className={`perm-tab-btn${safeActiveTab === 'active-property' ? ' active' : ''}`}
              onClick={() => setActiveTab('active-property')}
            >
              Active Property
              <span className={`perm-tab-badge${!isViewOnly && selectedPropertyIds.size === 0 ? ' none' : ''}`}>
                {isViewOnly ? properties.length : selectedPropertyIds.size}/{properties.length}
              </span>
            </button>
          );

          const renderBlockButton = (block: ModuleBlock) => {
            const key = blockKey(block);
            const label = block.type === 'standalone' ? moduleLabel(block.module) : block.label;
            const codes = block.type === 'standalone'
              ? (permsByModule[block.module]?.map((p) => p.code) ?? [])
              : block.modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []);
            const selCount = codes.filter((c) => selectedPerms.has(c)).length;
            return (
              <button
                key={key}
                type="button"
                className={`perm-tab-btn${safeActiveTab === key ? ' active' : ''}`}
                onClick={() => setActiveTab(key)}
              >
                {label}
                <span className={`perm-tab-badge${selCount === 0 ? ' none' : ''}`}>
                  {selCount}/{codes.length}
                </span>
              </button>
            );
          };

          return (
            <div>
              {/* Select-all header */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <input
                  type="checkbox"
                  checked={allPermsChecked}
                  ref={(el) => { if (el) el.indeterminate = somePermsChecked; }}
                  onChange={toggleAllPerms}
                  disabled={isViewOnly}
                />
                <span style={{ fontWeight: 600, fontSize: '0.95rem' }}>Permissions</span>
                <span className="perm-count">{selectedPerms.size} selected</span>
                {isViewOnly && <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 400 }}>— view only</span>}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                  <ArrowUpDown size={13} style={{ color: 'var(--text-tertiary)' }} />
                  <select
                    className="filter-select"
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    style={{ borderRadius: 10, fontSize: 12, padding: '7px 28px 7px 10px' }}
                  >
                    <option value="menu">Sort by Menu</option>
                    <option value="az">Sort A-Z</option>
                    <option value="group">Sort by Group</option>
                  </select>
                </div>
              </div>

              {/* GROUP MODE: group pill-tab buttons → show all modules of active group at once */}
              {groupClusters && safeSuperGroup ? (
                <>
                  {/* Group tab bar — same pill-button style as Sort by Menu / A-Z tabs */}
                  <div className="perm-tabs-bar">
                    {groupClusters.map((cluster) => {
                      const isActive = cluster.label === safeSuperGroup.label;
                      const allCodes = cluster.entries.flatMap((e) =>
                        e === 'active-property' ? [] :
                        (e.type === 'standalone'
                          ? (permsByModule[e.module]?.map((p) => p.code) ?? [])
                          : e.modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []))
                      );
                      const selCount = allCodes.filter((c) => selectedPerms.has(c)).length;
                      return (
                        <button
                          key={cluster.label}
                          type="button"
                          className={`perm-tab-btn${isActive ? ' active' : ''}`}
                          onClick={() => setActiveSuperGroup(cluster.label)}
                        >
                          {cluster.label}
                          <span className={`perm-tab-badge${selCount === 0 ? ' none' : ''}`}>
                            {selCount}/{allCodes.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Content: render ALL blocks/modules of the active group as a full grid */}
                  <div className="perm-tabs-content">
                    {safeSuperGroup.entries.map((entry) => {
                      if (entry === 'active-property') {
                        const effectivePropertyIds = isViewOnly
                          ? new Set(properties.map((p) => p.id))
                          : selectedPropertyIds;
                        return (
                          <div key="active-property" style={{ marginBottom: 20 }}>
                            <div className="perm-tabs-header">
                              <input type="checkbox" checked readOnly disabled={isViewOnly} />
                              <h4>Active Property</h4>
                              <span className="text-muted text-small">{effectivePropertyIds.size}/{properties.length}</span>
                            </div>
                            <div className="perm-actions" style={{ paddingLeft: 0 }}>
                              {properties.map((p) => (
                                <label key={p.id} className={`perm-item ${effectivePropertyIds.has(p.id) ? 'selected' : ''}`}>
                                  <input type="checkbox" checked={effectivePropertyIds.has(p.id)} onChange={() => toggleProperty(p.id)} disabled={isViewOnly} />
                                  <span style={{ textTransform: 'none' }}>{p.name}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      }
                      const block = entry;
                      if (block.type === 'standalone') {
                        const perms = modulePerms(block.module);
                        const selectedCount = perms.filter((p) => selectedPerms.has(p.code)).length;
                        const allChecked = perms.length > 0 && selectedCount === perms.length;
                        const someChecked = selectedCount > 0 && !allChecked;
                        return (
                          <div key={blockKey(block)} style={{ marginBottom: 20 }}>
                            <div className="perm-tabs-header">
                              <input type="checkbox" checked={allChecked}
                                ref={(el) => { if (el) el.indeterminate = someChecked; }}
                                onChange={() => toggleModuleAll(block.module)} disabled={isViewOnly} />
                              <h4>{moduleLabel(block.module)}</h4>
                              <span className="text-muted text-small">{selectedCount}/{perms.length}</span>
                            </div>
                            <div className="perm-tree-list" style={{ marginLeft: 0, paddingLeft: 0, borderLeft: 'none' }}>
                              {perms.map((p) => (
                                <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                                  <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, block.module)} disabled={isViewOnly} />
                                  <span>{permissionLabel(p.code, block.module)}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      }
                      // Section block — render full module grid
                      const sectionCodes = block.modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []);
                      const selectedCount = sectionCodes.filter((c) => selectedPerms.has(c)).length;
                      const sectionAllChecked = sectionCodes.length > 0 && selectedCount === sectionCodes.length;
                      const sectionSomeChecked = selectedCount > 0 && !sectionAllChecked;
                      return (
                        <div key={blockKey(block)} style={{ marginBottom: 24 }}>
                          <div className="perm-group-section-header">
                            <input type="checkbox" checked={sectionAllChecked}
                              ref={(el) => { if (el) el.indeterminate = sectionSomeChecked; }}
                              onChange={() => toggleSectionAll(block.modules)} disabled={isViewOnly} />
                            <span>{block.label}</span>
                            <span className="text-muted text-small">{selectedCount}/{sectionCodes.length}</span>
                          </div>
                          <div className="perm-module-grid">
                            {block.modules.filter((m) => !CHILD_MODULES.has(m)).map((module) => {
                              const perms = modulePerms(module);
                              const mSelectedCount = perms.filter((p) => selectedPerms.has(p.code)).length;
                              const mAllChecked = perms.length > 0 && mSelectedCount === perms.length;
                              const mSomeChecked = mSelectedCount > 0 && !mAllChecked;
                              const childModules = (NESTED_MODULES[module] ?? []).filter((m) => permsByModule[m]?.length > 0);
                              return (
                                <div key={module} className="perm-tag-group">
                                  <div className="perm-module-header" style={{ cursor: 'pointer' }} onClick={() => toggleModuleCollapse(module)}>
                                    <span className="perm-collapse-btn">
                                      {expandedModules.has(module) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                                    </span>
                                    <span className="perm-h-line" aria-hidden="true" />
                                    <input type="checkbox" checked={mAllChecked}
                                      ref={(el) => { if (el) el.indeterminate = mSomeChecked; }}
                                      onChange={() => toggleModuleAll(module)}
                                      onClick={(e) => e.stopPropagation()}
                                      disabled={isViewOnly}
                                    />
                                    <span className="perm-module-name">
                                      {moduleLabel(module)}
                                      {module === 'unit' && !isViewOnly && (
                                        <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }}
                                          onClick={(e) => { e.stopPropagation(); setFloorModalOpen(true); }}>
                                          All Floor{selectedFloorNumbers.size > 0 ? ` (${selectedFloorNumbers.size})` : ''}
                                        </button>
                                      )}
                                    </span>
                                    <span className="text-muted text-small">{mSelectedCount}/{perms.length}</span>
                                  </div>
                                  {expandedModules.has(module) && (
                                    <div className="perm-tree-list">
                                      {perms.map((p) => (
                                        <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                                          <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, module)} disabled={isViewOnly} />
                                          <span>{permissionLabel(p.code, module)}</span>
                                        </label>
                                      ))}
                                    </div>
                                  )}
                                  {childModules.length > 0 && (
                                    <div className="perm-submodule-list">
                                      {childModules.map((child) => {
                                        const childPerms = modulePerms(child);
                                        const cSelectedCount = childPerms.filter((p) => selectedPerms.has(p.code)).length;
                                        const cAllChecked = childPerms.length > 0 && cSelectedCount === childPerms.length;
                                        const cSomeChecked = cSelectedCount > 0 && !cAllChecked;
                                        return (
                                          <div key={child} className="perm-submodule-entry">
                                            <div className="perm-tag-group">
                                              <div className="perm-module-header" style={{ cursor: 'pointer' }} onClick={() => toggleModuleCollapse(child)}>
                                                <span className="perm-collapse-btn">
                                                  {expandedModules.has(child) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                                                </span>
                                                <span className="perm-h-line" aria-hidden="true" />
                                                <input type="checkbox" checked={cAllChecked}
                                                  ref={(el) => { if (el) el.indeterminate = cSomeChecked; }}
                                                  onChange={() => toggleModuleAll(child)}
                                                  onClick={(e) => e.stopPropagation()}
                                                  disabled={isViewOnly}
                                                />
                                                <span className="perm-module-name">{moduleLabel(child)}</span>
                                                <span className="text-muted text-small">{cSelectedCount}/{childPerms.length}</span>
                                              </div>
                                              {expandedModules.has(child) && (
                                                <div className="perm-tree-list">
                                                  {childPerms.map((p) => (
                                                    <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                                                      <input type="checkbox" checked={selectedPerms.has(p.code)} onChange={() => togglePerm(p.code, child)} disabled={isViewOnly} />
                                                      <span>{permissionLabel(p.code, child)}</span>
                                                    </label>
                                                  ))}
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                /* MENU / A-Z MODE: tab bar + single-block content panel */
                <>
                  <div className="perm-tabs-bar">
                    {renderActivePropertyButton()}
                    {blocks.map((block) => renderBlockButton(block))}
                  </div>
                  <div className="perm-tabs-content">
                    {renderTabContent()}
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {!isViewOnly && roleId && selectedPerms.size < 2 && (
          <p style={{ color: 'var(--warning)', fontSize: '0.85rem' }}>
            {selectedPerms.size === 0
              ? 'No permissions selected — this role will end up with no access.'
              : 'Only one permission selected.'} Check at least two permissions before assigning.
          </p>
        )}

        {!isViewOnly && roleId && properties.length > 0 && selectedPropertyIds.size === 0 && (
          <p style={{ color: 'var(--warning)', fontSize: '0.85rem' }}>
            No active property selected — check at least one property before assigning.
          </p>
        )}

        {!isViewOnly && (
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => navigate('/admin/roles')}>Cancel</button>
            <PermissionGuard permission="roles.manage">
              <button type="submit" className="btn btn-primary" disabled={!roleId || saving}>Assign Permissions</button>
            </PermissionGuard>
          </div>
        )}

        {isViewOnly && (
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => navigate('/admin/roles')}>← Back to Roles</button>
          </div>
        )}
      </form>


      {floorModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <div className="modal-header">
              <h2>All Floor</h2>
              <button className="modal-close" onClick={() => setFloorModalOpen(false)}>✕</button>
            </div>
            <div className="modal-body">
              <p className="text-muted text-small" style={{ marginBottom: 16 }}>
                Check the floor numbers this role can access. Leave all unchecked for unrestricted (all floors).
              </p>
              {floorOptions.length === 0 ? (
                <p className="text-muted text-small">
                  No floors available — check an active property with floors set up first.
                </p>
              ) : (
                <>
                  <label className="perm-item" style={{ marginBottom: 12 }}>
                    <input type="checkbox" checked={allFloorsChecked} onChange={toggleAllFloors} />
                    <span>Select All</span>
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                    {floorOptions.map((n) => (
                      <label
                        key={n}
                        className={`perm-item ${selectedFloorNumbers.has(n) ? 'selected' : ''}`}
                        style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}
                      >
                        <input type="checkbox" checked={selectedFloorNumbers.has(n)} onChange={() => toggleFloor(n)} />
                        <span style={{ textTransform: 'uppercase' }}>Floor {n}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={() => setFloorModalOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
