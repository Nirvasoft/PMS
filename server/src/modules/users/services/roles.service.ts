import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { getUserPropertyScope } from '../../../middleware/propertyAccessGuard';
import { permissionResolver } from '../helpers/permission-resolver';

export interface RoleCallerScope {
  userId: string;
  isSuperAdmin: boolean;
  effectivePermissions?: Set<string>;
  ownRoleIds?: Set<string>;
  allowedPropertyIds?: string[] | null;
}

const isSuperAdminRoleName = (name: string): boolean =>
  name.toLowerCase().replace(/\s+/g, '_') === 'super_admin';

const isPortalSystemRole = (name: string, isSystem: boolean): boolean =>
  isSystem && ['tenant', 'resident'].includes(name.trim().toLowerCase());

const isDeveloperPermissionCode = (code: string): boolean =>
  code.startsWith('developer-');

export class RolesService {
  /** Resolve caller's permission ceiling, own role IDs, and property scope for 3-tier delegation */
  async resolveCallerScope(userId: string, isSuperAdmin: boolean): Promise<RoleCallerScope> {
    if (isSuperAdmin) {
      return { userId, isSuperAdmin: true };
    }

    const [effectivePerms, userRoles, allowedPropertyIds] = await Promise.all([
      permissionResolver.getEffectivePermissions(userId),
      prisma.userRole.findMany({ where: { userId }, select: { roleId: true } }),
      getUserPropertyScope(userId),
    ]);

    return {
      userId,
      isSuperAdmin: false,
      effectivePermissions: new Set(effectivePerms),
      ownRoleIds: new Set(userRoles.map((ur) => ur.roleId)),
      allowedPropertyIds,
    };
  }

  /** Assert that a caller is allowed to assign/remove all specified roleIds within their company */
  async assertRolesAssignable(roleIds: string[], scope: RoleCallerScope, companyId?: string): Promise<void> {
    const clean = Array.from(new Set(roleIds.filter(Boolean)));
    if (clean.length === 0) return;

    const roles = await prisma.role.findMany({
      where: { id: { in: clean }, ...(companyId ? { companyId } : {}) },
      include: { rolePermissions: { include: { permission: { select: { code: true, isActive: true } } } } },
    });
    if (companyId && roles.length !== clean.length) {
      throw AppError.notFound('Role');
    }
    if (scope.isSuperAdmin) return;

    const callerPerms = scope.effectivePermissions ?? new Set<string>();
    for (const role of roles) {
      if (isSuperAdminRoleName(role.name)) {
        throw AppError.forbidden('Only Super Admin can assign the Super Admin role');
      }
      const activeCodes = role.rolePermissions
        .filter((rp) => rp.permission.isActive)
        .map((rp) => rp.permission.code);
      const outOfScope = activeCodes.some((c) => !callerPerms.has(c));
      if (outOfScope) {
        throw AppError.forbidden(
          `You cannot assign role "${role.name}" because it has permissions beyond your own`,
        );
      }
    }
  }

  /** List roles for a company */
  async findAll(companyId: string, includePermissions = false, callerScope?: RoleCallerScope) {
    const isRestricted = Boolean(callerScope && !callerScope.isSuperAdmin);
    const callerPerms = callerScope?.effectivePermissions ?? new Set<string>();
    const ownRoleIds = callerScope?.ownRoleIds ?? new Set<string>();

    const roles = await prisma.role.findMany({
      where: { companyId },
      include: {
        rolePermissions: { include: { permission: true } },
        _count: { select: { userRoles: true } },
      },
      orderBy: { name: 'asc' },
    });

    // Hide internal Tenant/Resident portal system roles from admin Role & Permission lists
    // (managed automatically via Tenant Detail -> Enable Portal Access).
    const staffRoles = roles.filter((r) => !isPortalSystemRole(r.name, r.isSystem));

    // Hide roles above the caller's own permission level (Super Admin + any role with permissions
    // beyond the caller's own ceiling). Always keep the caller's own role visible.
    const visibleRoles = isRestricted
      ? staffRoles.filter((r) => {
          if (isSuperAdminRoleName(r.name)) return false;
          if (ownRoleIds.has(r.id)) return true;
          const activeCodes = r.rolePermissions
            .filter((rp) => rp.permission.isActive)
            .map((rp) => rp.permission.code);
          return activeCodes.every((c) => callerPerms.has(c));
        })
      : staffRoles;

    return visibleRoles.map((r) => {
      const activeCodes = r.rolePermissions
        .filter((rp) => rp.permission.isActive)
        .map((rp) => rp.permission.code);
      const isOwnRole = isRestricted && ownRoleIds.has(r.id);
      const withinCeiling = !isRestricted || activeCodes.every((c) => callerPerms.has(c));
      const canManage = !r.isSystem && !isOwnRole && withinCeiling;
      const canAssign = !isSuperAdminRoleName(r.name) ? withinCeiling : !isRestricted;

      const base = {
        id: r.id,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        isActive: r.isActive,
        userCount: r._count.userRoles,
        permissionCount: r.rolePermissions.length,
        isOwnRole,
        canManage,
        canAssign,
      };

      if (includePermissions) {
        return {
          ...base,
          permissions: r.rolePermissions.map((rp) => ({
            code: rp.permission.code,
            name: rp.permission.name,
            module: rp.permission.module,
            action: rp.permission.action,
          })),
        };
      }
      return base;
    });
  }

  /** Get single role with permissions and property/floor scope */
  async findById(roleId: string, callerScope: RoleCallerScope | undefined, companyId: string) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, companyId },
      include: {
        rolePermissions: { include: { permission: true } },
        roleProperties: { include: { property: { select: { id: true, name: true } } } },
        roleFloors: true,
        _count: { select: { userRoles: true } },
      },
    });
    if (!role) throw AppError.notFound('Role');

    const isRestricted = Boolean(callerScope && !callerScope.isSuperAdmin);
    if (isRestricted && (isSuperAdminRoleName(role.name) || isPortalSystemRole(role.name, role.isSystem))) {
      throw AppError.notFound('Role');
    }

    const activeCodes = role.rolePermissions
      .filter((rp) => rp.permission.isActive)
      .map((rp) => rp.permission.code);
    const callerPerms = callerScope?.effectivePermissions ?? new Set<string>();
    const isOwnRole = isRestricted && Boolean(callerScope?.ownRoleIds?.has(role.id));
    const withinCeiling = !isRestricted || activeCodes.every((c) => callerPerms.has(c));
    if (isRestricted && !isOwnRole && !withinCeiling) {
      throw AppError.notFound('Role');
    }
    const canManage = !role.isSystem && !isOwnRole && withinCeiling;
    const canAssign = !isSuperAdminRoleName(role.name) ? withinCeiling : !isRestricted;

    return {
      ...role,
      permissions: role.rolePermissions.map((rp) => rp.permission),
      properties: role.roleProperties.map((rp) => rp.property),
      propertyIds: role.roleProperties.map((rp) => rp.propertyId),
      floorNumbers: role.roleFloors.map((rf) => rf.floorNumber).sort((a, b) => a - b),
      userCount: role._count.userRoles,
      isOwnRole,
      canManage,
      canAssign,
    };
  }

  /** Filter propertyIds down to ones that actually belong to this company */
  private async resolveCompanyPropertyIds(propertyIds: string[], companyId: string): Promise<string[]> {
    if (propertyIds.length === 0) return [];
    const properties = await prisma.property.findMany({
      where: { id: { in: propertyIds }, companyId },
      select: { id: true },
    });
    return properties.map((p) => p.id);
  }

  private normalizeFloorNumbers(floorNumbers: number[]): number[] {
    return [...new Set(floorNumbers.filter((n) => Number.isInteger(n) && n > 0))];
  }

  /** Create a new role with permissions and optional property/floor scope */
  async create(
    dto: { name: string; description?: string; permissionCodes: string[]; propertyIds?: string[]; floorNumbers?: number[] },
    companyId: string,
    createdBy: string,
    callerScope?: RoleCallerScope,
  ) {
    const isRestricted = Boolean(callerScope && !callerScope.isSuperAdmin);
    if (isRestricted) {
      if (isSuperAdminRoleName(dto.name)) {
        throw AppError.forbidden('Cannot create a role named Super Admin');
      }
      const callerPerms = callerScope!.effectivePermissions ?? new Set<string>();
      const disallowed = (dto.permissionCodes ?? []).filter((c) => !callerPerms.has(c));
      if (disallowed.length > 0) {
        throw AppError.forbidden('You can only grant permissions that you possess');
      }
    }

    // Developer permissions are restricted to Super Admin only
    const effectivePermissionCodes = isSuperAdminRoleName(dto.name)
      ? dto.permissionCodes
      : (dto.permissionCodes ?? []).filter((c) => !isDeveloperPermissionCode(c));

    // Find permission IDs from codes
    const permissions = await prisma.permission.findMany({
      where: { code: { in: effectivePermissionCodes }, isActive: true },
    });
    let propertyIds = dto.propertyIds ? await this.resolveCompanyPropertyIds(dto.propertyIds, companyId) : [];

    // If caller is scoped to specific properties, enforce property scope ceiling
    if (isRestricted && callerScope?.allowedPropertyIds && callerScope.allowedPropertyIds.length > 0) {
      const allowedSet = new Set(callerScope.allowedPropertyIds);
      if (propertyIds.length === 0) {
        propertyIds = [...callerScope.allowedPropertyIds];
      } else if (propertyIds.some((id) => !allowedSet.has(id))) {
        throw AppError.forbidden('You can only scope roles to properties you have access to');
      }
    }

    const floorNumbers = dto.floorNumbers ? this.normalizeFloorNumbers(dto.floorNumbers) : [];

    const role = await prisma.$transaction(async (tx) => {
      const r = await tx.role.create({
        data: {
          companyId,
          name: dto.name,
          description: dto.description,
          createdBy,
        },
      });

      if (permissions.length > 0) {
        await tx.rolePermission.createMany({
          data: permissions.map((p) => ({
            roleId: r.id,
            permissionId: p.id,
            grantedBy: createdBy,
          })),
        });
      }

      if (propertyIds.length > 0) {
        await tx.roleProperty.createMany({
          data: propertyIds.map((propertyId) => ({ roleId: r.id, propertyId })),
        });
      }

      if (floorNumbers.length > 0) {
        await tx.roleFloor.createMany({
          data: floorNumbers.map((floorNumber) => ({ roleId: r.id, floorNumber })),
        });
      }

      return r;
    });

    return this.findById(role.id, callerScope, companyId);
  }

  /** Update role name/description, permissions, and property/floor scope */
  async update(
    roleId: string,
    dto: { name?: string; description?: string; permissionCodes?: string[]; propertyIds?: string[]; floorNumbers?: number[] },
    updatedBy: string,
    callerScope: RoleCallerScope | undefined,
    companyId: string,
  ) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, companyId },
      include: { rolePermissions: { include: { permission: { select: { code: true, isActive: true } } } } },
    });
    if (!role) throw AppError.notFound('Role');
    if (role.isSystem) throw AppError.forbidden('Cannot modify a system role');

    const isRestricted = Boolean(callerScope && !callerScope.isSuperAdmin);
    if (isRestricted) {
      if (isSuperAdminRoleName(role.name) || (dto.name && isSuperAdminRoleName(dto.name))) {
        throw AppError.forbidden('Cannot modify or rename a role to Super Admin');
      }
      if (callerScope!.ownRoleIds?.has(roleId)) {
        throw AppError.forbidden('You cannot modify your own role');
      }
      const callerPerms = callerScope!.effectivePermissions ?? new Set<string>();
      const existingActiveCodes = role.rolePermissions
        .filter((rp) => rp.permission.isActive)
        .map((rp) => rp.permission.code);
      if (existingActiveCodes.some((c) => !callerPerms.has(c))) {
        throw AppError.forbidden('You cannot modify a role that has permissions beyond your own');
      }
      if (dto.permissionCodes) {
        const disallowed = dto.permissionCodes.filter((c) => !callerPerms.has(c));
        if (disallowed.length > 0) {
          throw AppError.forbidden('You can only grant permissions that you possess');
        }
      }
    }

    const propertyIds = dto.propertyIds ? await this.resolveCompanyPropertyIds(dto.propertyIds, role.companyId) : undefined;
    if (isRestricted && propertyIds !== undefined && callerScope?.allowedPropertyIds && callerScope.allowedPropertyIds.length > 0) {
      const allowedSet = new Set(callerScope.allowedPropertyIds);
      if (propertyIds.length === 0 || propertyIds.some((id) => !allowedSet.has(id))) {
        throw AppError.forbidden('You can only scope roles to properties you have access to');
      }
    }
    const floorNumbers = dto.floorNumbers ? this.normalizeFloorNumbers(dto.floorNumbers) : undefined;

    await prisma.$transaction(async (tx) => {
      if (dto.name || dto.description !== undefined) {
        await tx.role.update({
          where: { id: roleId },
          data: {
            ...(dto.name && { name: dto.name }),
            ...(dto.description !== undefined && { description: dto.description }),
          },
        });
      }

      if (dto.permissionCodes) {
        // Developer permissions are restricted to Super Admin only
        const effectivePermissionCodes = isSuperAdminRoleName(role.name)
          ? dto.permissionCodes
          : dto.permissionCodes.filter((c) => !isDeveloperPermissionCode(c));

        // Replace all permissions
        await tx.rolePermission.deleteMany({ where: { roleId } });

        const permissions = await tx.permission.findMany({
          where: { code: { in: effectivePermissionCodes }, isActive: true },
        });

        if (permissions.length > 0) {
          await tx.rolePermission.createMany({
            data: permissions.map((p) => ({
              roleId,
              permissionId: p.id,
              grantedBy: updatedBy,
            })),
          });
        }
      }

      if (propertyIds) {
        // Replace all property scope (empty array = unrestricted, all properties)
        await tx.roleProperty.deleteMany({ where: { roleId } });
        if (propertyIds.length > 0) {
          await tx.roleProperty.createMany({
            data: propertyIds.map((propertyId) => ({ roleId, propertyId })),
          });
        }
      }

      if (floorNumbers) {
        // Replace all floor scope (empty array = unrestricted, all floors)
        await tx.roleFloor.deleteMany({ where: { roleId } });
        if (floorNumbers.length > 0) {
          await tx.roleFloor.createMany({
            data: floorNumbers.map((floorNumber) => ({ roleId, floorNumber })),
          });
        }
      }
    });

    // Invalidate cache outside transaction
    if (dto.permissionCodes || propertyIds || floorNumbers) {
      await permissionResolver.invalidateCacheForRole(roleId);
    }

    return this.findById(roleId, callerScope, companyId);
  }

  /** Delete a role (guard: not system, no active users, respects 3-tier ceiling) */
  async delete(roleId: string, callerScope: RoleCallerScope | undefined, companyId: string) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, companyId },
      include: {
        _count: { select: { userRoles: true } },
        rolePermissions: { include: { permission: { select: { code: true, isActive: true } } } },
      },
    });
    if (!role) throw AppError.notFound('Role');
    if (role.isSystem) throw AppError.forbidden('Cannot delete a system role');

    const isRestricted = Boolean(callerScope && !callerScope.isSuperAdmin);
    if (isRestricted) {
      if (isSuperAdminRoleName(role.name)) {
        throw AppError.forbidden('Cannot delete the Super Admin role');
      }
      if (callerScope!.ownRoleIds?.has(roleId)) {
        throw AppError.forbidden('You cannot delete your own role');
      }
      const callerPerms = callerScope!.effectivePermissions ?? new Set<string>();
      const existingActiveCodes = role.rolePermissions
        .filter((rp) => rp.permission.isActive)
        .map((rp) => rp.permission.code);
      if (existingActiveCodes.some((c) => !callerPerms.has(c))) {
        throw AppError.forbidden('You cannot delete a role that has permissions beyond your own');
      }
    }

    if (role._count.userRoles > 0) {
      throw AppError.conflict(
        `Cannot delete role. ${role._count.userRoles} user(s) are assigned to this role.`,
        'ROLE_HAS_USERS',
      );
    }

    await permissionResolver.invalidateCacheForRole(roleId);
    await prisma.role.delete({ where: { id: roleId } });
  }

  /** Create role from template (intersects with caller's ceiling for non-Super-Admin) */
  async createFromTemplate(
    templateId: string,
    name: string,
    companyId: string,
    createdBy: string,
    callerScope?: RoleCallerScope,
  ) {
    const template = await prisma.roleTemplate.findUnique({ where: { id: templateId } });
    if (!template) throw AppError.notFound('Role template');

    const permissionCodes =
      callerScope && !callerScope.isSuperAdmin && callerScope.effectivePermissions
        ? template.permissions.filter((c) => callerScope.effectivePermissions!.has(c))
        : template.permissions;

    return this.create(
      { name, description: template.description || undefined, permissionCodes },
      companyId,
      createdBy,
      callerScope,
    );
  }

  private defaultTemplatesEnsured = false;

  /** Ensure ready-made PMS Role Templates exist in DB (idempotent) */
  private async ensureDefaultTemplates() {
    if (this.defaultTemplatesEnsured) return;
    try {
      const activePerms = await prisma.permission.findMany({
        where: { isActive: true },
        select: { code: true, module: true, action: true },
      });
      const activeCodeSet = new Set(activePerms.map((p) => p.code));
      const pick = (predicate: (p: { code: string; module: string; action: string }) => boolean) =>
        activePerms.filter(predicate).map((p) => p.code);
      const pickExact = (codes: string[]) => codes.filter((c) => activeCodeSet.has(c));

      const presets: Array<{ name: string; description: string; permissions: string[] }> = [
        {
          name: 'Property Admin',
          description: 'Full day-to-day property, leasing, billing, finance & staff management (excludes Developer)',
          permissions: pick((p) => !p.code.startsWith('developer-') && p.code !== 'companies.provision'),
        },
        {
          name: 'Accountant',
          description: 'Billing, AR receipts & collections, AP vouchers, Finance/GL, and financial reports',
          permissions: pick(
            (p) =>
              p.code === 'dashboard.view' ||
              p.module.startsWith('billing-') ||
              p.module === 'charge-category' ||
              p.module === 'currency-rate' ||
              p.module === 'meter' ||
              p.module.startsWith('ar-') ||
              p.module.startsWith('ap-') ||
              p.module.startsWith('finance-') ||
              ['reports-invoices', 'reports-meter-records', 'reports-charge-types', 'reports-executive', 'reports-bi'].includes(p.module) ||
              ['properties.read', 'unit.read', 'tenants.read', 'leases.read', 'settings-profile.read', 'settings-profile.write'].includes(p.code),
          ),
        },
        {
          name: 'Leasing Officer',
          description: 'Tenants, leases, CRM leads, visitor parking, documents, and tenant portal onboarding',
          permissions: pick(
            (p) =>
              p.code === 'dashboard.view' ||
              ['tenants', 'leases', 'crm-leads', 'crm-campaigns', 'documents', 'notifications'].includes(p.module) ||
              ['parking-overview', 'parking-allocations', 'parking-visitors'].includes(p.module) ||
              ['reports-leases', 'reports-tenants', 'reports-units'].includes(p.module) ||
              ['properties.read', 'unit.read', 'floor.read', 'billing-invoices.read', 'settings-profile.read', 'settings-profile.write'].includes(p.code),
          ),
        },
        {
          name: 'Maintenance Staff',
          description: 'Maintenance tickets, preventive schedules, facility assets, and inventory management',
          permissions: pick(
            (p) =>
              p.code === 'dashboard.view' ||
              p.module.startsWith('maintenance-') ||
              p.module.startsWith('facility-') ||
              p.module.startsWith('inventory-') ||
              ['properties.read', 'unit.read', 'floor.read', 'settings-profile.read', 'settings-profile.write'].includes(p.code),
          ),
        },
        {
          name: 'Security & Housekeeping',
          description: 'Security incidents, patrol logs, gate logs, visitor blacklist, and housekeeping tasks',
          permissions: pick(
            (p) =>
              p.code === 'dashboard.view' ||
              p.module.startsWith('security-') ||
              p.module.startsWith('housekeeping-') ||
              ['parking-visitors', 'parking-gate-logs', 'parking-vehicles'].includes(p.module) ||
              ['properties.read', 'unit.read', 'settings-profile.read', 'settings-profile.write'].includes(p.code),
          ),
        },
        {
          name: 'Viewer (Read-Only)',
          description: 'View-only access to dashboard, properties, tenants, leases, billing, and reports',
          permissions: pickExact([
            'dashboard.view',
            'properties.read', 'unit.read', 'floor.read', 'tenants.read', 'leases.read',
            'billing-dashboard.read', 'billing-invoices.read', 'ar-receipts.read', 'ar-aging.read',
            'reports-executive.read', 'reports-invoices.read', 'reports-leases.read',
            'reports-tenants.read', 'reports-units.read', 'reports-meter-records.read',
            'settings-profile.read',
          ]),
        },
      ];

      for (const preset of presets) {
        if (preset.permissions.length === 0) continue;
        await prisma.roleTemplate.upsert({
          where: { name: preset.name },
          create: preset,
          update: { description: preset.description, permissions: preset.permissions },
        });
      }
      this.defaultTemplatesEnsured = true;
    } catch {
      // Non-fatal fallback
    }
  }

  /** List role templates (excludes Super Admin system template) */
  async getTemplates() {
    await this.ensureDefaultTemplates();
    const templates = await prisma.roleTemplate.findMany({ orderBy: { name: 'asc' } });
    return templates.filter((t) => !isSuperAdminRoleName(t.name));
  }
}

export const rolesService = new RolesService();
