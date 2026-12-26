import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpDown, MinusSquare, PlusSquare, X } from 'lucide-react';
import {
  useGetRolesQuery, useGetRoleQuery, useGetPermissionsQuery, useUpdateRoleMutation,
  useUpdateMenuPreferencesMutation,
  type PermissionsByModule,
} from '../../../store/api/usersApi';
import { useGetPropertiesQuery } from '../../../store/api/propertiesApi';
import { useRefreshAuth } from '../../../hooks/useRefreshAuth';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { MODULE_SECTIONS, sortByMenuOrder, moduleLabel } from '../../../utils/permissionModules';
import { useAppSelector } from '../../../store';
import { isSuperAdminRole as isCallerSuperAdminRole } from '../../../utils/permissions';
import {
  SUPER_ADMIN_LOCKED_PERMS,
  getSuperAdminHiddenPerms,
  setSuperAdminHiddenPerms,
} from '../../../utils/superAdminMenuPrefs';
import toast from 'react-hot-toast';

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
  const currentUser = useAppSelector((s) => s.auth.user);
  const callerIsSuperAdmin = isCallerSuperAdminRole(currentUser?.roles ?? []);
  const { data: rolesData } = useGetRolesQuery({ includePermissions: false });
  const { data: permsData } = useGetPermissionsQuery();
  const [updateRole, { isLoading: saving }] = useUpdateRoleMutation();
  const [updateMenuPreferences, { isLoading: savingMenuPrefs }] = useUpdateMenuPreferencesMutation();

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

  // System roles, caller's own role, and out-of-scope roles are shown in view-only mode.
  const allRoles = rolesData?.data ?? [];
  const selectedRoleData = allRoles.find((r) => r.id === roleId);
  const { data: roleDetail } = useGetRoleQuery(roleId, { skip: !roleId });
  const isSystemRole = Boolean(roleDetail?.data?.isSystem ?? selectedRoleData?.isSystem);
  const roleNameNormalized = (roleDetail?.data?.name ?? selectedRoleData?.name ?? '').toLowerCase().replace(/\s+/g, '_');
  const isSuperAdminRole = roleNameNormalized === 'super_admin';
  const isSuperAdminMenuCustomize = isSuperAdminRole && callerIsSuperAdmin;
  const isOwnRole = Boolean(roleDetail?.data?.isOwnRole ?? selectedRoleData?.isOwnRole);
  const canManageRole = (roleDetail?.data?.canManage ?? selectedRoleData?.canManage) !== false;
  const isViewOnly = (isSystemRole && !isSuperAdminMenuCustomize) || isOwnRole || (!isSuperAdminMenuCustomize && !canManageRole);
  const isPropertyReadOnly = isSystemRole || isViewOnly;

  const rawPermsByModule: PermissionsByModule = permsData?.data ?? {};
  // For Super Admin Menu Visibility mode, show only each module's menu-visibility (read/view/use)
  // permission — hide all create/update/delete/write sub-permissions since Super Admin always keeps full write access.
  const permsByModule: PermissionsByModule = isSuperAdminMenuCustomize
    ? Object.fromEntries(
        Object.entries(rawPermsByModule).map(([mod, list]) => {
          const menuPerms = list.filter((p) => p.action === 'read' || p.action === 'view' || p.action === 'use');
          return [mod, menuPerms.length > 0 ? [menuPerms[0]] : list.slice(0, 1)];
        }),
      )
    : rawPermsByModule;
  const modules = sortByMenuOrder(
    Object.keys(permsByModule).filter((m) => {
      if (!(permsByModule[m]?.length > 0)) return false;
      if (!isSuperAdminRole && (MODULE_SECTIONS[m] === 'Developer' || m.startsWith('developer-'))) {
        return false;
      }
      return true;
    }),
  );
  // "az" and "group" both alphabetize the tabs and the modules within them — "az" additionally
  // alphabetizes the permission items inside each module (see modulePerms below).
  const blocks = sortMode === 'menu' ? groupModulesBySection(modules) : groupModulesByGroupName(modules);
  const allCodes = modules.flatMap((m) => permsByModule[m]?.map((p) => p.code) ?? []);
  const modulePerms = (module: string) => {
    const perms = permsByModule[module] ?? [];
    return sortMode === 'az' ? sortPermsAlphabetically(perms, module) : perms;
  };

  // Pre-tag whatever the selected role already has, once per role selection.
  // If the role has no property scoping yet, default to the first property — at least
  // one must always stay checked, so wait for properties to load before initializing.
  if (roleId && roleDetail && permsData && initializedFor !== roleId) {
    if (isSystemRole) {
      // Super Admin can toggle menu visibility directly here; core safety permissions stay locked ON.
      const hiddenPerms = isSuperAdminMenuCustomize
        ? getSuperAdminHiddenPerms(currentUser?.id)
        : new Set<string>();
      const visibleCodes = allCodes.filter((c) => !hiddenPerms.has(c) || SUPER_ADMIN_LOCKED_PERMS.has(c));
      setSelectedPerms(new Set(visibleCodes));
      setSelectedPropertyIds(new Set(properties.map((p) => p.id)));
      setSelectedFloorNumbers(new Set());
      setExpandedModules(new Set(modules));
      setInitializedFor(roleId);
    } else {
      const existingPropertyIds = roleDetail.data.propertyIds ?? [];
      if (existingPropertyIds.length > 0 || propertiesData) {
        const allowedCodeSet = new Set(allCodes);
        const checkedPerms = new Set(
          (roleDetail.data.permissions?.map((p) => p.code) ?? []).filter((c) => allowedCodeSet.has(c)),
        );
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
    if (isSuperAdminMenuCustomize && SUPER_ADMIN_LOCKED_PERMS.has(code)) {
      toast.error('Core Dashboard & Roles permissions must stay enabled for Super Admin');
      return;
    }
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
    const toggleable = isSuperAdminMenuCustomize
      ? codes.filter((c) => !SUPER_ADMIN_LOCKED_PERMS.has(c))
      : codes;
    const allSelected = toggleable.length > 0 && toggleable.every((c) => selectedPerms.has(c));
    const next = new Set(selectedPerms);
    toggleable.forEach((c) => allSelected ? next.delete(c) : next.add(c));
    setSelectedPerms(allSelected ? next : withParentViewCascade(next, permsByModule));
    if (!allSelected) autoExpandModules([module]);
  };

  const toggleSectionAll = (sectionModules: string[]) => {
    const codes = sectionModules.flatMap((m) => (permsByModule[m] ?? []).map((p) => p.code));
    const toggleable = isSuperAdminMenuCustomize
      ? codes.filter((c) => !SUPER_ADMIN_LOCKED_PERMS.has(c))
      : codes;
    const allSelected = toggleable.length > 0 && toggleable.every((c) => selectedPerms.has(c));
    const next = new Set(selectedPerms);
    toggleable.forEach((c) => allSelected ? next.delete(c) : next.add(c));
    setSelectedPerms(allSelected ? next : withParentViewCascade(next, permsByModule));
    if (!allSelected) autoExpandModules(sectionModules);
  };

  const allPermsChecked = allCodes.length > 0 && allCodes.every((c) => selectedPerms.has(c));
  const somePermsChecked = selectedPerms.size > 0 && !allPermsChecked;

  const toggleAllPerms = () => {
    if (isSuperAdminMenuCustomize) {
      setSelectedPerms(
        allPermsChecked
          ? new Set(allCodes.filter((c) => SUPER_ADMIN_LOCKED_PERMS.has(c)))
          : new Set(allCodes),
      );
      if (!allPermsChecked) setExpandedModules(new Set(modules));
      return;
    }
    setSelectedPerms(allPermsChecked ? new Set() : new Set(allCodes));
    if (!allPermsChecked) setExpandedModules(new Set(modules));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleId) return;
    if (isSuperAdminMenuCustomize) {
      const hiddenCodes = allCodes.filter(
        (c) => !selectedPerms.has(c) && !SUPER_ADMIN_LOCKED_PERMS.has(c),
      );
      try {
        await updateMenuPreferences({ hiddenPermissions: hiddenCodes }).unwrap();
        setSuperAdminHiddenPerms(hiddenCodes, currentUser?.id);
        toast.success('Super Admin menu visibility saved');
        navigate('/admin/roles');
      } catch (err: unknown) {
        const apiErr = err as { data?: { errors?: { message: string }[] } };
        toast.error(apiErr.data?.errors?.[0]?.message || 'Failed to save menu visibility');
      }
      return;
    }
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
    <div className="page-content ud-page">
      {/* Top Action Bar — exact same title & Close button X/Y position as Roles List */}
      <div className="page-header ud-top-bar">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>
                {isSuperAdminMenuCustomize
                  ? 'Super Admin Menu Visibility'
                  : isViewOnly
                    ? 'View Permissions'
                    : 'Assign Permissions'}
              </h1>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
            {isSuperAdminMenuCustomize && !allPermsChecked && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setSelectedPerms(new Set(allCodes))}
              >
                Show All
              </button>
            )}
            {!isViewOnly && (
              <PermissionGuard permission="roles.manage">
                <button
                  type="submit"
                  form="assign-perm-form"
                  className="pms-act-btn pms-act-btn--primary"
                  disabled={!roleId || saving || savingMenuPrefs}
                >
                  {saving || savingMenuPrefs ? 'Saving…' : 'Save'}
                </button>
              </PermissionGuard>
            )}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/admin/roles')}
            >
              Close
            </button>
          </div>
        </div>
      </div>

      {/* Unified Role Header + Permissions Body Card */}
      <section className="ud-body ud-unified ap-unified">
        <div className="ap-role-band ud-unified-hero">
          <div className="ap-role-main">
            <div className="ud-title-row" style={{ marginBottom: selectedRoleData?.description ? 2 : 0 }}>
              <h2 className="ud-name">{selectedRoleData?.name ?? '—'}</h2>
              {isSystemRole ? (
                <span className="role-chip system">System</span>
              ) : isOwnRole ? (
                <span className="role-chip">Your Role (Read-Only)</span>
              ) : !canManageRole ? (
                <span className="role-chip">Locked (Read-Only)</span>
              ) : (
                <span className="status-badge active">Custom Role</span>
              )}
            </div>
            {selectedRoleData?.description && (
              <p className="ap-role-desc">{selectedRoleData.description}</p>
            )}
          </div>
          {roleId && (
            <div className="ap-role-stats">
              <span className="ud-code">
                {selectedPerms.size} / {allCodes.length} {isSuperAdminMenuCustomize ? 'Menus' : 'Permissions'}
              </span>
              <span className="ud-code">
                {isSystemRole ? properties.length : selectedPropertyIds.size} / {properties.length} Properties
              </span>
              <span className="ud-code">
                {isSystemRole || selectedFloorNumbers.size === 0 ? 'All Floors' : `${selectedFloorNumbers.size} Floors`}
              </span>
            </div>
          )}
        </div>

        <div className="ap-unified-body">
        <form id="assign-perm-form" onSubmit={handleSubmit} className="detail-form ap-form">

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
            // System roles always show all properties as checked
            const effectivePropertyIds = isSystemRole
              ? new Set(properties.map((p) => p.id))
              : selectedPropertyIds;

            if (safeActiveTab === 'active-property') {
              return (
                <>
                  <div className="perm-tabs-header">
                    <input type="checkbox" checked readOnly title="Active Property is always enabled" disabled={isPropertyReadOnly} />
                    <h4>Active Property</h4>
                    <span className="text-muted text-small">{effectivePropertyIds.size}/{properties.length}</span>
                  </div>
                  <div className="perm-actions" style={{ paddingLeft: 0 }}>
                    {properties.map((p) => (
                      <label key={p.id} className={`perm-item ${effectivePropertyIds.has(p.id) ? 'selected' : ''}`}>
                        <input type="checkbox" checked={effectivePropertyIds.has(p.id)} onChange={() => toggleProperty(p.id)} disabled={isPropertyReadOnly} />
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
              const allLocked = isSuperAdminMenuCustomize && perms.every((p) => SUPER_ADMIN_LOCKED_PERMS.has(p.code));
              return (
                <>
                  <div className="perm-tabs-header">
                    <input
                      type="checkbox" checked={allChecked}
                      ref={(el) => { if (el) el.indeterminate = someChecked; }}
                      onChange={() => toggleModuleAll(block.module)}
                      disabled={isViewOnly || allLocked}
                      title={allLocked ? 'Required for Super Admin' : undefined}
                    />
                    <h4>{moduleLabel(block.module)}</h4>
                    <span className="text-muted text-small">{selectedCount}/{perms.length}</span>
                  </div>
                  <div className="perm-tree-list" style={{ marginLeft: 0, paddingLeft: 0, borderLeft: 'none' }}>
                    {perms.map((p) => {
                      const locked = isSuperAdminMenuCustomize && SUPER_ADMIN_LOCKED_PERMS.has(p.code);
                      return (
                        <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                          <input
                            type="checkbox"
                            checked={selectedPerms.has(p.code)}
                            onChange={() => togglePerm(p.code, block.module)}
                            disabled={isViewOnly || locked}
                            title={locked ? 'Required for Super Admin' : undefined}
                          />
                          <span>{isSuperAdminMenuCustomize ? 'Show in Menu' : permissionLabel(p.code, block.module)}</span>
                        </label>
                      );
                    })}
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
                    {modulePerms(block.modules[0]).map((p) => {
                      const locked = isSuperAdminMenuCustomize && SUPER_ADMIN_LOCKED_PERMS.has(p.code);
                      return (
                        <label key={p.code} className={`perm-tree-item ${selectedPerms.has(p.code) ? 'selected' : ''}`}>
                          <input
                            type="checkbox"
                            checked={selectedPerms.has(p.code)}
                            onChange={() => togglePerm(p.code, block.modules[0])}
                            disabled={isViewOnly || locked}
                            title={locked ? 'Required for Super Admin' : undefined}
                          />
                          <span>{isSuperAdminMenuCustomize ? 'Show in Menu' : permissionLabel(p.code, block.modules[0])}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="perm-module-grid">
                    {block.modules.filter((m) => !CHILD_MODULES.has(m)).map((module) => {
                      const perms = modulePerms(module);
                      const mSelectedCount = perms.filter((p) => selectedPerms.has(p.code)).length;
                      const mAllChecked = perms.length > 0 && mSelectedCount === perms.length;
                      const mSomeChecked = mSelectedCount > 0 && !mAllChecked;
                      const mAllLocked = isSuperAdminMenuCustomize && perms.every((p) => SUPER_ADMIN_LOCKED_PERMS.has(p.code));
                      const childModules = (NESTED_MODULES[module] ?? []).filter((m) => permsByModule[m]?.length > 0);
                      return (
                        <div key={module} className="perm-tag-group">
                          <div
                            className="perm-module-header"
                            style={{ cursor: isSuperAdminMenuCustomize ? (mAllLocked ? 'not-allowed' : 'pointer') : 'pointer' }}
                            onClick={() => {
                              if (isSuperAdminMenuCustomize) {
                                if (!mAllLocked) toggleModuleAll(module);
                              } else {
                                toggleModuleCollapse(module);
                              }
                            }}
                          >
                            {!isSuperAdminMenuCustomize && (
                              <>
                                <span className="perm-collapse-btn">
                                  {expandedModules.has(module) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                                </span>
                                <span className="perm-h-line" aria-hidden="true" />
                              </>
                            )}
                            <input type="checkbox" checked={mAllChecked}
                              ref={(el) => { if (el) el.indeterminate = mSomeChecked; }}
                              onChange={() => toggleModuleAll(module)}
                              onClick={(e) => e.stopPropagation()}
                              disabled={isViewOnly || mAllLocked}
                              title={mAllLocked ? 'Required for Super Admin' : undefined}
                            />
                            <span className="perm-module-name">
                              {moduleLabel(module)}
                              {module === 'unit' && !isPropertyReadOnly && (
                                <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }}
                                  onClick={(e) => { e.stopPropagation(); setFloorModalOpen(true); }}>
                                  All Floor{selectedFloorNumbers.size > 0 ? ` (${selectedFloorNumbers.size})` : ''}
                                </button>
                              )}
                            </span>
                            {!isSuperAdminMenuCustomize && (
                              <span className="text-muted text-small">{mSelectedCount}/{perms.length}</span>
                            )}
                          </div>
                          {!isSuperAdminMenuCustomize && expandedModules.has(module) && (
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
                                const cAllLocked = isSuperAdminMenuCustomize && childPerms.every((p) => SUPER_ADMIN_LOCKED_PERMS.has(p.code));
                                return (
                                  <div key={child} className="perm-submodule-entry">
                                    <div className="perm-tag-group">
                                      <div
                                        className="perm-module-header"
                                        style={{ cursor: isSuperAdminMenuCustomize ? (cAllLocked ? 'not-allowed' : 'pointer') : 'pointer' }}
                                        onClick={() => {
                                          if (isSuperAdminMenuCustomize) {
                                            if (!cAllLocked) toggleModuleAll(child);
                                          } else {
                                            toggleModuleCollapse(child);
                                          }
                                        }}
                                      >
                                        {!isSuperAdminMenuCustomize && (
                                          <>
                                            <span className="perm-collapse-btn">
                                              {expandedModules.has(child) ? <MinusSquare size={14} /> : <PlusSquare size={14} />}
                                            </span>
                                            <span className="perm-h-line" aria-hidden="true" />
                                          </>
                                        )}
                                        <input type="checkbox" checked={cAllChecked}
                                          ref={(el) => { if (el) el.indeterminate = cSomeChecked; }}
                                          onChange={() => toggleModuleAll(child)}
                                          onClick={(e) => e.stopPropagation()}
                                          disabled={isViewOnly || cAllLocked}
                                          title={cAllLocked ? 'Required for Super Admin' : undefined}
                                        />
                                        <span className="perm-module-name">
                                          {moduleLabel(child)}
                                          {child === 'unit' && !isPropertyReadOnly && (
                                            <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }}
                                              onClick={(e) => { e.stopPropagation(); setFloorModalOpen(true); }}>
                                              All Floor{selectedFloorNumbers.size > 0 ? ` (${selectedFloorNumbers.size})` : ''}
                                            </button>
                                          )}
                                        </span>
                                        {!isSuperAdminMenuCustomize && (
                                          <span className="text-muted text-small">{cSelectedCount}/{childPerms.length}</span>
                                        )}
                                      </div>
                                      {!isSuperAdminMenuCustomize && expandedModules.has(child) && (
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
              <span className={`perm-tab-badge${!isPropertyReadOnly && selectedPropertyIds.size === 0 ? ' none' : ''}`}>
                {isPropertyReadOnly ? properties.length : selectedPropertyIds.size}/{properties.length}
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
          <p className="ap-warn-note">
            {selectedPerms.size === 0
              ? 'No permissions selected — this role will end up with no access.'
              : 'Only one permission selected.'} Check at least two permissions before saving.
          </p>
        )}

        {!isViewOnly && roleId && properties.length > 0 && selectedPropertyIds.size === 0 && (
          <p className="ap-warn-note">
            No active property selected — check at least one property before saving.
          </p>
        )}
        </form>
        </div>
      </section>


      {floorModalOpen && (
        <div className="ud-modal-overlay" onClick={() => setFloorModalOpen(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ap-floor-title">
            <div className="ud-modal-head">
              <div>
                <h2 id="ap-floor-title">All Floor</h2>
                <p>Check the floor numbers this role can access. Leave all unchecked for all floors.</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setFloorModalOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              {floorOptions.length === 0 ? (
                <p className="ud-empty-note">
                  No floors available — check an active property with floors set up first.
                </p>
              ) : (
                <>
                  <label className="perm-item" style={{ marginBottom: 4 }}>
                    <input type="checkbox" checked={allFloorsChecked} onChange={toggleAllFloors} />
                    <span>Select All ({floorOptions.length})</span>
                  </label>
                  <div className="ap-floor-grid">
                    {floorOptions.map((n) => (
                      <label
                        key={n}
                        className={`perm-item ap-floor-item ${selectedFloorNumbers.has(n) ? 'selected' : ''}`}
                      >
                        <input type="checkbox" checked={selectedFloorNumbers.has(n)} onChange={() => toggleFloor(n)} />
                        <span>Floor {n}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setFloorModalOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
