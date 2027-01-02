import type { Prisma } from '@prisma/client';
import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { permissionResolver } from '../helpers/permission-resolver';

const USER_SORT_FIELDS: Record<
  string,
  (order: 'asc' | 'desc') => Prisma.UserOrderByWithRelationInput | Prisma.UserOrderByWithRelationInput[]
> = {
  fullName: (order) => [
    { profile: { firstName: order } },
    { profile: { lastName: order } },
    { email: order },
  ],
  employeeId: (order) => ({ profile: { employeeId: order } }),
  email: (order) => ({ email: order }),
  phone: (order) => [{ profile: { phone: order } }, { profile: { mobile: order } }],
  jobTitle: (order) => ({ profile: { jobTitle: order } }),
  department: (order) => ({ profile: { department: { name: order } } }),
  isActive: (order) => ({ isActive: order }),
  lastLoginAt: (order) => ({ lastLoginAt: order }),
  createdAt: (order) => ({ createdAt: order }),
};

const SUPER_ADMIN_LOCKED_PERMS = new Set(['dashboard.view', 'roles.read', 'roles.manage']);

export class UsersService {
  private menuPrefsTableReady = false;

  private async ensureMenuPrefsTable(): Promise<void> {
    if (this.menuPrefsTableReady) return;
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS user_menu_preferences (
        user_id TEXT PRIMARY KEY,
        hidden_permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    this.menuPrefsTableReady = true;
  }

  /** Get persisted hidden menu permission codes for a user (used by Super Admin dynamic menu) */
  async getMenuPreferences(userId: string): Promise<{ hiddenPermissions: string[] }> {
    await this.ensureMenuPrefsTable();
    const rows = await prisma.$queryRawUnsafe<Array<{ hidden_permissions: unknown }>>(
      `SELECT hidden_permissions FROM user_menu_preferences WHERE user_id = $1 LIMIT 1`,
      userId,
    );
    const raw = rows[0]?.hidden_permissions;
    const list = Array.isArray(raw)
      ? raw.filter((c): c is string => typeof c === 'string' && !SUPER_ADMIN_LOCKED_PERMS.has(c))
      : [];
    return { hiddenPermissions: Array.from(new Set(list)) };
  }

  /** Save persisted hidden menu permission codes for a user */
  async updateMenuPreferences(userId: string, hiddenPermissions: string[]): Promise<{ hiddenPermissions: string[] }> {
    await this.ensureMenuPrefsTable();
    const clean = Array.from(
      new Set(
        (Array.isArray(hiddenPermissions) ? hiddenPermissions : []).filter(
          (c): c is string => typeof c === 'string' && !SUPER_ADMIN_LOCKED_PERMS.has(c),
        ),
      ),
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO user_menu_preferences (user_id, hidden_permissions, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (user_id)
       DO UPDATE SET hidden_permissions = EXCLUDED.hidden_permissions, updated_at = NOW()`,
      userId,
      JSON.stringify(clean),
    );
    return { hiddenPermissions: clean };
  }

  /** Check whether a target user holds Super Admin or any role with permissions beyond caller's ceiling */
  async isUserAboveCaller(targetUserId: string, callerPermissions: Set<string>): Promise<boolean> {
    const userRoles = await prisma.userRole.findMany({
      where: { userId: targetUserId },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: { select: { code: true, isActive: true } } },
            },
          },
        },
      },
    });
    for (const ur of userRoles) {
      const normalized = ur.role.name.toLowerCase().replace(/\s+/g, '_');
      if (normalized === 'super_admin') return true;
      const activeCodes = ur.role.rolePermissions
        .filter((rp) => rp.permission.isActive)
        .map((rp) => rp.permission.code);
      if (activeCodes.some((c) => !callerPermissions.has(c))) {
        return true;
      }
    }
    return false;
  }

  /** Check whether a user holds the Super Admin role */
  async isUserSuperAdmin(userId: string): Promise<boolean> {
    const match = await prisma.userRole.findFirst({
      where: { userId, role: { name: 'Super Admin' } },
      select: { id: true },
    });
    return Boolean(match);
  }

  /** Check whether any of the given roleIds corresponds to Super Admin */
  async containsSuperAdminRole(roleIds: string[]): Promise<boolean> {
    const clean = roleIds.filter(Boolean);
    if (clean.length === 0) return false;
    const match = await prisma.role.findFirst({
      where: { id: { in: clean }, name: 'Super Admin' },
      select: { id: true },
    });
    return Boolean(match);
  }

  /** List users with filters and pagination */
  async findAll(companyId: string, query: {
    search?: string; departmentId?: string; roleId?: string;
    isActive?: boolean; page?: number; limit?: number;
    sort?: string; order?: 'asc' | 'desc';
    excludeSuperAdmins?: boolean;
    callerUserId?: string;
    callerPermissions?: Set<string>;
  }) {
    const {
      search, departmentId, roleId, isActive, page = 1, limit = 20,
      sort = 'createdAt', order = 'desc', excludeSuperAdmins = false,
      callerUserId, callerPermissions,
    } = query;

    const where: Record<string, unknown> = { companyId, deletedAt: null };
    if (isActive !== undefined) where.isActive = isActive;

    // For non-Super-Admin callers, exclude Super Admin users AND any user holding a role
    // whose active permissions exceed the caller's own permission ceiling (except the caller themselves).
    if (excludeSuperAdmins) {
      const excludedRoleIds: string[] = [];
      if (callerPermissions) {
        const companyRoles = await prisma.role.findMany({
          where: { companyId },
          include: {
            rolePermissions: {
              include: { permission: { select: { code: true, isActive: true } } },
            },
          },
        });
        for (const r of companyRoles) {
          const normalized = r.name.toLowerCase().replace(/\s+/g, '_');
          const activeCodes = r.rolePermissions
            .filter((rp) => rp.permission.isActive)
            .map((rp) => rp.permission.code);
          if (normalized === 'super_admin' || activeCodes.some((c) => !callerPermissions.has(c))) {
            excludedRoleIds.push(r.id);
          }
        }
      }
      const higherRoleFilter = excludedRoleIds.length > 0
        ? { userRoles: { some: { roleId: { in: excludedRoleIds } } } }
        : { userRoles: { some: { role: { name: 'Super Admin' } } } };

      where.NOT = callerUserId
        ? { AND: [{ id: { not: callerUserId } }, higherRoleFilter] }
        : higherRoleFilter;
    }
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { profile: { firstName: { contains: search, mode: 'insensitive' } } },
        { profile: { lastName: { contains: search, mode: 'insensitive' } } },
        { profile: { employeeId: { contains: search, mode: 'insensitive' } } },
        { profile: { phone: { contains: search, mode: 'insensitive' } } },
        { profile: { mobile: { contains: search, mode: 'insensitive' } } },
      ];
    }

    // Filter by department via profile
    const profileWhere: Record<string, unknown> = {};
    if (departmentId) profileWhere.departmentId = departmentId;

    // Filter by role via userRoles
    const userRolesWhere = roleId ? { some: { roleId } } : undefined;

    const [data, total] = await Promise.all([
      prisma.user.findMany({
        where: {
          ...where,
          ...(departmentId ? { profile: { ...profileWhere } } : {}),
          ...(roleId ? { userRoles: userRolesWhere } : {}),
        },
        include: {
          profile: { include: { department: { select: { id: true, name: true } } } },
          userRoles: { include: { role: { select: { id: true, name: true } } } },
        },
        orderBy: (USER_SORT_FIELDS[sort] ?? USER_SORT_FIELDS['createdAt']!)(order),
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.user.count({
        where: {
          ...where,
          ...(departmentId ? { profile: { ...profileWhere } } : {}),
          ...(roleId ? { userRoles: userRolesWhere } : {}),
        },
      }),
    ]);

    return {
      data: data.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.profile ? `${u.profile.firstName} ${u.profile.lastName}` : u.email,
        phone: u.profile?.phone ?? null,
        mobile: u.profile?.mobile ?? null,
        employeeId: u.profile?.employeeId ?? null,
        jobTitle: u.profile?.jobTitle,
        avatarUrl: u.profile?.avatarUrl,
        department: u.profile?.department,
        roles: u.userRoles.map((ur) => ur.role),
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt,
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Get detailed user info with permissions */
  async findById(userId: string, companyId?: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, ...(companyId ? { companyId } : {}) },
      include: {
        profile: {
          include: {
            department: { select: { id: true, name: true } },
            position: { select: { id: true, name: true, level: true } },
          },
        },
        userRoles: {
          include: {
            role: {
              select: {
                id: true,
                name: true,
                roleProperties: { include: { property: { select: { id: true, name: true } } } },
              },
            },
          },
        },
        permissionOverrides: {
          include: { permission: { select: { code: true, name: true, module: true } } },
        },
      },
    });

    if (!user) throw AppError.notFound('User');

    const effectivePermissions = await permissionResolver.getEffectivePermissions(userId);

    return {
      id: user.id,
      email: user.email,
      firstName: user.profile?.firstName,
      lastName: user.profile?.lastName,
      phone: user.profile?.phone,
      mobile: user.profile?.mobile,
      avatarUrl: user.profile?.avatarUrl,
      jobTitle: user.profile?.jobTitle,
      employeeId: user.profile?.employeeId,
      dateOfJoining: user.profile?.dateOfJoining,
      notes: user.profile?.notes,
      address: user.profile?.notes,
      timezone: user.profile?.timezone,
      locale: user.profile?.locale,
      department: user.profile?.department,
      position: user.profile?.position,
      roles: user.userRoles.map((ur) => ({
        id: ur.role.id,
        name: ur.role.name,
        propertyId: ur.propertyId,
        expiresAt: ur.expiresAt,
        // Role-level "Active Property" scope (set on the role itself, distinct from
        // this UserRole's own propertyId assignment scope above).
        scopedProperties: ur.role.roleProperties.map((rp) => rp.property),
      })),
      permissionOverrides: user.permissionOverrides.map((o) => ({
        id: o.id,
        permissionCode: o.permission.code,
        permissionName: o.permission.name,
        module: o.permission.module,
        overrideType: o.overrideType,
        reason: o.reason,
        expiresAt: o.expiresAt,
      })),
      effectivePermissions,
      isActive: user.isActive,
      mfaEnabled: user.mfaEnabled,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    };
  }

  /** Create user with profile and optional role assignment */
  async create(dto: {
    email: string; firstName: string; lastName: string; jobTitle?: string;
    departmentId?: string; positionId?: string; roleIds?: string[];
  }, companyId: string) {
    const email = dto.email.toLowerCase().trim();

    // Check uniqueness
    const existing = await prisma.user.findUnique({
      where: { uq_users_email_company: { email, companyId } },
    });
    if (existing) throw AppError.conflict('A user with this email already exists in your organization.', 'EMAIL_ALREADY_EXISTS');

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          companyId,
          email,
          mustChangePassword: true,
        },
      });

      await tx.userProfile.create({
        data: {
          userId: user.id,
          firstName: dto.firstName,
          lastName: dto.lastName,
          jobTitle: dto.jobTitle,
          departmentId: dto.departmentId,
          positionId: dto.positionId,
        },
      });

      // Assign roles (verify every roleId belongs to this company)
      if (dto.roleIds?.length) {
        const uniqueRoleIds = Array.from(new Set(dto.roleIds.filter(Boolean)));
        const validRoles = await tx.role.findMany({
          where: { id: { in: uniqueRoleIds }, companyId },
          select: { id: true },
        });
        if (validRoles.length !== uniqueRoleIds.length) {
          throw AppError.notFound('Role');
        }
        await tx.userRole.createMany({
          data: uniqueRoleIds.map((roleId) => ({ userId: user.id, roleId })),
        });
      }

      return user;
    });
  }

  /** Update user profile */
  async updateProfile(userId: string, dto: Record<string, unknown>, companyId?: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, ...(companyId ? { companyId } : {}) },
    });
    if (!user) throw AppError.notFound('User');

    const allowedKeys = [
      'firstName', 'lastName', 'phone', 'mobile', 'avatarUrl',
      'jobTitle', 'departmentId', 'positionId', 'employeeId',
      'dateOfJoining', 'notes', 'timezone', 'locale',
    ] as const;

    const cleanData: Record<string, unknown> = {};
    for (const key of allowedKeys) {
      if (dto[key] !== undefined) {
        cleanData[key] = dto[key];
      }
    }
    if (dto.address !== undefined && cleanData.notes === undefined) {
      cleanData.notes = dto.address;
    }

    await prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        firstName: (cleanData.firstName as string) || '',
        lastName: (cleanData.lastName as string) || '',
        ...cleanData,
      },
      update: cleanData,
    });

    return this.findById(userId, companyId);
  }

  /** Deactivate user — revoke tokens, invalidate cache */
  async deactivate(userId: string, reason: string, companyId?: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, ...(companyId ? { companyId } : {}) },
    });
    if (!user) throw AppError.notFound('User');

    await prisma.user.update({
      where: { id: userId },
      data: { isActive: false },
    });

    // Revoke all refresh tokens
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: `deactivated: ${reason}` },
    });

    await permissionResolver.invalidateCache(userId);
  }

  /** Reactivate a deactivated user */
  async reactivate(userId: string, companyId?: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, ...(companyId ? { companyId } : {}) },
    });
    if (!user) throw AppError.notFound('User');
    if (user.isActive) throw AppError.validation('User is already active');

    await prisma.user.update({
      where: { id: userId },
      data: { isActive: true },
    });
  }

  /** Admin resets user password — generates temporary password, forces change on next login */
  async adminResetPassword(userId: string, companyId?: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, ...(companyId ? { companyId } : {}) },
    });
    if (!user) throw AppError.notFound('User');

    // Generate a random temporary password
    const crypto = await import('crypto');
    const tempPassword = 'Tmp' + crypto.randomBytes(4).toString('hex') + '!1';

    const { passwordService } = await import('../../auth/services/password.service');
    const hash = await passwordService.hash(tempPassword);

    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hash, mustChangePassword: true },
    });

    // Revoke all existing sessions
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'admin_password_reset' },
    });

    return { temporaryPassword: tempPassword, mustChangePassword: true };
  }

  /** Assign a role to a user */
  async assignRole(
    userId: string,
    dto: { roleId: string; propertyId?: string; expiresAt?: string },
    grantedBy: string,
    companyId?: string,
  ) {
    // Verify both user and role belong to caller's company
    const [user, role] = await Promise.all([
      prisma.user.findFirst({ where: { id: userId, ...(companyId ? { companyId } : {}) } }),
      prisma.role.findFirst({ where: { id: dto.roleId, ...(companyId ? { companyId } : {}) } }),
    ]);
    if (!user) throw AppError.notFound('User');
    if (!role) throw AppError.notFound('Role');
    if (user.companyId !== role.companyId) throw AppError.validation('Role does not belong to the same company');

    await prisma.userRole.upsert({
      where: {
        uq_user_role: {
          userId,
          roleId: dto.roleId,
        },
      },
      create: {
        userId,
        roleId: dto.roleId,
        propertyId: dto.propertyId,
        grantedBy,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      },
      update: {
        propertyId: dto.propertyId,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        grantedBy,
      },
    });

    await permissionResolver.invalidateCache(userId);
  }

  /** Remove a role from a user */
  async removeRole(userId: string, roleId: string, companyId?: string) {
    if (companyId) {
      const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
      if (!user) throw AppError.notFound('User');
    }
    await prisma.userRole.deleteMany({ where: { userId, roleId } });
    await permissionResolver.invalidateCache(userId);
  }

  /** Add or update a per-user permission override */
  async setPermissionOverride(
    userId: string,
    dto: {
      permissionCode: string; overrideType: 'grant' | 'revoke'; reason?: string; expiresAt?: string;
    },
    grantedBy: string,
    companyId?: string,
  ) {
    if (companyId) {
      const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
      if (!user) throw AppError.notFound('User');
    }
    const perm = await prisma.permission.findUnique({ where: { code: dto.permissionCode } });
    if (!perm) throw AppError.notFound('Permission');

    await prisma.userPermissionOverride.upsert({
      where: { uq_user_perm_override: { userId, permissionId: perm.id } },
      create: {
        userId,
        permissionId: perm.id,
        overrideType: dto.overrideType,
        reason: dto.reason,
        grantedBy,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      },
      update: {
        overrideType: dto.overrideType,
        reason: dto.reason,
        grantedBy,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
    });

    await permissionResolver.invalidateCache(userId);
  }

  /** Remove a permission override */
  async removePermissionOverride(userId: string, overrideId: string, companyId?: string) {
    if (companyId) {
      const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
      if (!user) throw AppError.notFound('User');
    }
    await prisma.userPermissionOverride.deleteMany({ where: { id: overrideId, userId } });
    await permissionResolver.invalidateCache(userId);
  }

  /** Get overrides for a user */
  async getPermissionOverrides(userId: string, companyId?: string) {
    if (companyId) {
      const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
      if (!user) throw AppError.notFound('User');
    }
    return prisma.userPermissionOverride.findMany({
      where: { userId },
      include: { permission: true, grantor: { include: { profile: true } } },
      orderBy: { grantedAt: 'desc' },
    });
  }
}

export const usersService = new UsersService();
