import { prisma } from '../../common/database';
import { logger } from '../../common/logger';
import { AppError } from '../../common/errors';
import { sequenceService, extractTrailingSequenceNumber } from '../../common/sequence.service';
import { ensurePropertySetupScope, resolveEffectivePropertyId } from '../../common/propertySetupScope';
import { isAccountingIntegrationActive } from '../integrations/v6Status.helper';

const DEFAULT_PAYMENT_METHODS = [
  { code: 'BANK_TRANSFER', name: 'Bank Transfer', isSystem: true, isActive: true },
  { code: 'CHEQUE', name: 'Cheque', isSystem: true, isActive: true },
  { code: 'CASH', name: 'Cash', isSystem: true, isActive: true },
  { code: 'ONLINE', name: 'Online', isSystem: true, isActive: true },
  { code: 'GIRO', name: 'GIRO', isSystem: true, isActive: true },
  { code: 'CREDIT_CARD', name: 'Credit Card', isSystem: true, isActive: true },
];

const seededPaymentMethodScopes = new Set<string>();

async function ensurePaymentMethodsTable(companyId: string, propertyId?: string | null) {
  await ensurePropertySetupScope();

  const effectivePropertyId = propertyId?.trim() || (await resolveEffectivePropertyId(companyId));
  const scopeKey = companyId;

  if (companyId && !seededPaymentMethodScopes.has(scopeKey)) {
    try {
      // Seed default payment methods only once for the company's initial property
      const count: number = -1; // Disabled auto-seeding of DEFAULT_PAYMENT_METHODS
      if (count === 0) {
        await prisma.paymentMethod.createMany({
          data: DEFAULT_PAYMENT_METHODS.map((pm) => ({
            companyId,
            propertyId: effectivePropertyId,
            code: pm.code,
            name: pm.name,
            isSystem: pm.isSystem,
            isActive: pm.isActive,
          })),
          skipDuplicates: true,
        });
      }
      seededPaymentMethodScopes.add(scopeKey);
    } catch (err) {
      logger.warn('Could not seed default payment methods automatically', err);
    }
  }
}

const paymentMethodInclude = {
  departmentCenter: { select: { id: true, code: true, name: true } },
  costCenter: { select: { id: true, code: true, name: true } },
};


export class GlSetupService {
  // ── Department Centers ──────────────────────

  async getDepartmentCenters(
    companyId: string,
    filters?: { propertyId?: string; isActive?: boolean; search?: string },
  ) {
    await ensurePropertySetupScope();
    const effectivePropertyId =
      filters?.propertyId?.trim() || (await resolveEffectivePropertyId(companyId));
    const where: any = {
      companyId,
      ...(effectivePropertyId ? { propertyId: effectivePropertyId } : {}),
    };
    if (filters?.isActive !== undefined) where.isActive = filters.isActive;
    if (filters?.search) {
      where.OR = [
        { code: { contains: filters.search, mode: 'insensitive' } },
        { name: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    return prisma.departmentCenter.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      include: {
        _count: { select: { costCenters: true, glAccounts: true } },
      },
    });
  }

  async createDepartmentCenter(companyId: string, data: any) {
    await ensurePropertySetupScope();
    const code = data.code.trim();
    const propertyId = await resolveEffectivePropertyId(companyId, data.propertyId);

    const duplicate = await prisma.departmentCenter.findFirst({
      where: {
        companyId,
        propertyId,
        code: { equals: code, mode: 'insensitive' },
      },
    });
    if (duplicate) {
      throw AppError.conflict(`Department code "${code}" already exists for this property`);
    }

    return prisma.departmentCenter.create({
      data: {
        companyId,
        propertyId,
        code,
        name: data.name.trim(),
        description: data.description || null,
        isActive: data.isActive ?? true,
        sortOrder: data.sortOrder ?? 0,
      },
      include: {
        _count: { select: { costCenters: true, glAccounts: true } },
      },
    });
  }

  async updateDepartmentCenter(id: string, companyId: string, data: any) {
    await ensurePropertySetupScope();
    const existing = await prisma.departmentCenter.findFirst({ where: { id, companyId } });
    if (!existing) throw new Error('Department not found');

    const targetPropertyId =
      data.propertyId !== undefined ? (data.propertyId || null) : existing.propertyId;

    if (data.code !== undefined) {
      const nextCode = data.code.trim();
      const duplicate = await prisma.departmentCenter.findFirst({
        where: {
          companyId,
          propertyId: targetPropertyId,
          id: { not: id },
          code: { equals: nextCode, mode: 'insensitive' },
        },
      });
      if (duplicate) {
        throw AppError.conflict(`Department code "${nextCode}" already exists for this property`);
      }
    }

    return prisma.departmentCenter.update({
      where: { id },
      data: {
        ...(data.propertyId !== undefined ? { propertyId: targetPropertyId } : {}),
        ...(data.code !== undefined ? { code: data.code.trim() } : {}),
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      },
      include: {
        _count: { select: { costCenters: true, glAccounts: true } },
      },
    });
  }

  async deleteDepartmentCenter(id: string, companyId: string) {
    await ensurePropertySetupScope();
    const existing = await prisma.departmentCenter.findFirst({ where: { id, companyId } });
    if (!existing) throw new Error('Department not found');
    await prisma.departmentCenter.delete({ where: { id } });
    return { deleted: true };
  }

  // ── Cost Centers ────────────────────────────

  async getCostCenters(
    companyId: string,
    filters?: { propertyId?: string; isActive?: boolean; departmentCenterId?: string; search?: string },
  ) {
    await ensurePropertySetupScope();
    const effectivePropertyId =
      filters?.propertyId?.trim() || (await resolveEffectivePropertyId(companyId));
    const where: any = {
      companyId,
      ...(effectivePropertyId ? { propertyId: effectivePropertyId } : {}),
    };
    if (filters?.isActive !== undefined) where.isActive = filters.isActive;
    if (filters?.departmentCenterId) where.departmentCenterId = filters.departmentCenterId;
    if (filters?.search) {
      where.OR = [
        { code: { contains: filters.search, mode: 'insensitive' } },
        { name: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    return prisma.costCenter.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        _count: { select: { glAccounts: true } },
      },
    });
  }

  async createCostCenter(companyId: string, data: any) {
    await ensurePropertySetupScope();
    const code = data.code.trim();
    const propertyId = await resolveEffectivePropertyId(companyId, data.propertyId);

    const duplicate = await prisma.costCenter.findFirst({
      where: {
        companyId,
        propertyId,
        code: { equals: code, mode: 'insensitive' },
      },
    });
    if (duplicate) {
      throw AppError.conflict(`Cost Center code "${code}" already exists for this property`);
    }

    return prisma.costCenter.create({
      data: {
        companyId,
        propertyId,
        code,
        name: data.name.trim(),
        departmentCenterId: data.departmentCenterId || null,
        description: data.description || null,
        isActive: data.isActive ?? true,
        sortOrder: data.sortOrder ?? 0,
      },
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        _count: { select: { glAccounts: true } },
      },
    });
  }

  async updateCostCenter(id: string, companyId: string, data: any) {
    await ensurePropertySetupScope();
    const existing = await prisma.costCenter.findFirst({ where: { id, companyId } });
    if (!existing) throw new Error('Cost Center not found');

    const targetPropertyId =
      data.propertyId !== undefined ? (data.propertyId || null) : existing.propertyId;

    if (data.code !== undefined) {
      const nextCode = data.code.trim();
      const duplicate = await prisma.costCenter.findFirst({
        where: {
          companyId,
          propertyId: targetPropertyId,
          id: { not: id },
          code: { equals: nextCode, mode: 'insensitive' },
        },
      });
      if (duplicate) {
        throw AppError.conflict(`Cost Center code "${nextCode}" already exists for this property`);
      }
    }

    return prisma.costCenter.update({
      where: { id },
      data: {
        ...(data.propertyId !== undefined ? { propertyId: targetPropertyId } : {}),
        ...(data.code !== undefined ? { code: data.code.trim() } : {}),
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.departmentCenterId !== undefined ? { departmentCenterId: data.departmentCenterId || null } : {}),
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      },
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        _count: { select: { glAccounts: true } },
      },
    });
  }

  async deleteCostCenter(id: string, companyId: string) {
    await ensurePropertySetupScope();
    const existing = await prisma.costCenter.findFirst({ where: { id, companyId } });
    if (!existing) throw new Error('Cost Center not found');
    await prisma.costCenter.delete({ where: { id } });
    return { deleted: true };
  }

  // ── Payment Methods ─────────────────────────

  async getPaymentMethods(
    companyId: string,
    filters?: { propertyId?: string; isActive?: boolean; search?: string },
  ) {
    await ensurePaymentMethodsTable(companyId, filters?.propertyId);

    const effectivePropertyId =
      filters?.propertyId?.trim() || (await resolveEffectivePropertyId(companyId));
    const where: any = {
      companyId,
      ...(effectivePropertyId ? { propertyId: effectivePropertyId } : {}),
    };
    if (filters?.isActive !== undefined) where.isActive = filters.isActive;
    if (filters?.search) {
      where.OR = [
        { code: { contains: filters.search, mode: 'insensitive' } },
        { name: { contains: filters.search, mode: 'insensitive' } },
        { glAccountCode: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    return prisma.paymentMethod.findMany({
      where,
      include: paymentMethodInclude,
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
  }

  async resolvePaymentMethodConfig(
    companyId: string,
    codeOrName?: string | null,
    propertyId?: string | null,
  ) {
    if (!codeOrName) return null;
    await ensurePaymentMethodsTable(companyId, propertyId);
    const normalized = codeOrName.trim();

    if (propertyId) {
      const byProperty = await prisma.paymentMethod.findFirst({
        where: {
          companyId,
          propertyId,
          OR: [
            { code: { equals: normalized, mode: 'insensitive' } },
            { name: { equals: normalized, mode: 'insensitive' } },
          ],
        },
        include: paymentMethodInclude,
      });
      if (byProperty) return byProperty;
      return prisma.paymentMethod.findFirst({
        where: {
          companyId,
          propertyId: null,
          OR: [
            { code: { equals: normalized, mode: 'insensitive' } },
            { name: { equals: normalized, mode: 'insensitive' } },
          ],
        },
        include: paymentMethodInclude,
      });
    }

    return prisma.paymentMethod.findFirst({
      where: {
        companyId,
        OR: [
          { code: { equals: normalized, mode: 'insensitive' } },
          { name: { equals: normalized, mode: 'insensitive' } },
        ],
      },
      include: paymentMethodInclude,
    });
  }

  async createPaymentMethod(companyId: string, data: any) {
    const propertyId = await resolveEffectivePropertyId(companyId, data.propertyId);
    await ensurePaymentMethodsTable(companyId, propertyId);

    const code = data.code.trim().toUpperCase();
    const existing = await prisma.paymentMethod.findFirst({
      where: {
        companyId,
        propertyId,
        code: { equals: code, mode: 'insensitive' },
      },
    });
    if (existing) {
      throw AppError.conflict(`Payment method code "${code}" already exists`);
    }

    if (await isAccountingIntegrationActive(companyId, propertyId)) {
      if (!data.glAccountCode?.trim() || !data.departmentCenterId?.trim() || !data.costCenterId?.trim()) {
        throw AppError.validation('GL Account, Department, and Cost Center are required');
      }
    }

    return prisma.paymentMethod.create({
      data: {
        companyId,
        propertyId,
        code,
        name: data.name.trim(),
        glAccountCode: data.glAccountCode?.trim() || null,
        departmentCenterId: data.departmentCenterId || null,
        costCenterId: data.costCenterId || null,
        isActive: data.isActive ?? true,
        isSystem: false,
      },
      include: paymentMethodInclude,
    });
  }

  async updatePaymentMethod(id: string, companyId: string, data: any) {
    await ensurePropertySetupScope();

    const existing = await prisma.paymentMethod.findFirst({ where: { id, companyId } });
    if (!existing) throw AppError.notFound('Payment method');

    const targetPropertyId =
      data.propertyId !== undefined ? (data.propertyId || null) : existing.propertyId;

    if (
      (data.glAccountCode !== undefined || data.departmentCenterId !== undefined || data.costCenterId !== undefined) &&
      (await isAccountingIntegrationActive(companyId, targetPropertyId))
    ) {
      const nextGl = data.glAccountCode !== undefined ? (data.glAccountCode?.trim() || '') : (existing.glAccountCode?.trim() || '');
      const nextDept = data.departmentCenterId !== undefined ? (data.departmentCenterId?.trim() || '') : (existing.departmentCenterId?.trim() || '');
      const nextCc = data.costCenterId !== undefined ? (data.costCenterId?.trim() || '') : (existing.costCenterId?.trim() || '');
      if (!nextGl || !nextDept || !nextCc) {
        throw AppError.validation('GL Account, Department, and Cost Center are required');
      }
    }

    if (data.code !== undefined) {
      const nextCode = data.code.trim().toUpperCase();
      const duplicate = await prisma.paymentMethod.findFirst({
        where: {
          companyId,
          propertyId: targetPropertyId,
          id: { not: id },
          code: { equals: nextCode, mode: 'insensitive' },
        },
      });
      if (duplicate) {
        throw AppError.conflict(`Payment method code "${nextCode}" already exists`);
      }
    }

    return prisma.paymentMethod.update({
      where: { id },
      data: {
        ...(data.propertyId !== undefined ? { propertyId: targetPropertyId } : {}),
        ...(data.code !== undefined ? { code: data.code.trim().toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.glAccountCode !== undefined ? { glAccountCode: data.glAccountCode?.trim() || null } : {}),
        ...(data.departmentCenterId !== undefined ? { departmentCenterId: data.departmentCenterId || null } : {}),
        ...(data.costCenterId !== undefined ? { costCenterId: data.costCenterId || null } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: paymentMethodInclude,
    });
  }

  async deletePaymentMethod(id: string, companyId: string) {
    await ensurePropertySetupScope();

    const existing = await prisma.paymentMethod.findFirst({ where: { id, companyId } });
    if (!existing) throw AppError.notFound('Payment method');
    await prisma.paymentMethod.delete({ where: { id } });
    return { deleted: true };
  }

  // ── Chart of Accounts ───────────────────────

  private async getInvoiceUsedAccountCodes(
    companyId: string,
    propertyId?: string | null,
  ): Promise<Set<string>> {
    const [arLines, arTenants, apLines] = await Promise.all([
      prisma.invoiceLine.findMany({
        where: {
          invoice: {
            companyId,
            ...(propertyId ? { propertyId } : {}),
            status: { not: 'void' },
          },
          chargeType: {
            glAccountCode: { not: null },
          },
        },
        select: {
          chargeType: { select: { glAccountCode: true } },
        },
        distinct: ['chargeTypeId'],
      }),
      prisma.invoice.findMany({
        where: {
          companyId,
          ...(propertyId ? { propertyId } : {}),
          status: { not: 'void' },
          tenant: {
            glAccountCode: { not: null },
          },
        },
        select: {
          tenant: { select: { glAccountCode: true } },
        },
        distinct: ['tenantId'],
      }),
      prisma.apInvoiceLine.findMany({
        where: {
          apInvoice: {
            companyId,
            ...(propertyId ? { propertyId } : {}),
            status: { not: 'void' },
          },
        },
        select: {
          glAccountCode: true,
          chargeType: { select: { glAccountCode: true } },
        },
      }),
    ]);

    const codes = new Set<string>();
    for (const line of arLines) {
      const code = line.chargeType?.glAccountCode?.trim().toLowerCase();
      if (code) codes.add(code);
    }
    for (const inv of arTenants) {
      const code = inv.tenant?.glAccountCode?.trim().toLowerCase();
      if (code) codes.add(code);
    }
    for (const line of apLines) {
      const directCode = line.glAccountCode?.trim().toLowerCase();
      if (directCode) codes.add(directCode);
      const chargeCode = line.chargeType?.glAccountCode?.trim().toLowerCase();
      if (chargeCode) codes.add(chargeCode);
    }
    return codes;
  }

  async getAccounts(
    companyId: string,
    filters: { propertyId?: string; accountType?: string; tree?: boolean },
  ) {
    await ensurePropertySetupScope();
    const where: any = { companyId, isActive: true };
    if (filters.propertyId) where.propertyId = filters.propertyId;
    if (filters.accountType) where.accountType = filters.accountType;

    const childrenWhere: any = { isActive: true };
    if (filters.propertyId) childrenWhere.propertyId = filters.propertyId;

    const [accounts, invoiceCodes] = await Promise.all([
      prisma.glAccount.findMany({
        where,
        orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
        include: {
          departmentCenter: { select: { id: true, code: true, name: true } },
          costCenter: { select: { id: true, code: true, name: true } },
          _count: { select: { journalLines: true } },
          children: {
            where: childrenWhere,
            orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
            include: {
              departmentCenter: { select: { id: true, code: true, name: true } },
              costCenter: { select: { id: true, code: true, name: true } },
              _count: { select: { journalLines: true } },
            },
          },
        },
      }),
      this.getInvoiceUsedAccountCodes(companyId, filters.propertyId),
    ]);

    // Also check if any account with the same code in this scope has journal lines
    const journalCodes = new Set<string>();
    for (const acc of accounts) {
      if ((acc._count?.journalLines ?? 0) > 0) {
        journalCodes.add(acc.code.trim().toLowerCase());
      }
    }

    const enrichAccount = (acc: any) => {
      const codeLower = (acc.code || '').trim().toLowerCase();
      const hasJournal = (acc._count?.journalLines ?? 0) > 0 || journalCodes.has(codeLower);
      const hasInvoice = invoiceCodes.has(codeLower);
      const isLockedByTransaction = hasJournal || hasInvoice;
      return {
        ...acc,
        hasJournal,
        hasInvoice,
        isLockedByTransaction,
        children: Array.isArray(acc.children) ? acc.children.map(enrichAccount) : acc.children,
      };
    };

    const enriched = accounts.map(enrichAccount);

    if (filters.tree) {
      // Return only root-level accounts (parentId null) with children nested
      return enriched.filter(a => !a.parentId);
    }
    return enriched;
  }

  async createAccount(companyId: string, data: any) {
    await ensurePropertySetupScope();

    const code = data.code.trim();
    const propertyId = await resolveEffectivePropertyId(companyId, data.propertyId);
    const departmentCenterId = data.departmentCenterId || null;
    const costCenterId = data.costCenterId || null;

    const existing = await prisma.glAccount.findFirst({
      where: {
        companyId,
        propertyId,
        code: { equals: code, mode: 'insensitive' },
        departmentCenterId,
        costCenterId,
      },
    });
    if (existing) {
      throw AppError.conflict(
        'A record with this Account Code, Department, and Cost Center already exists',
      );
    }

    return prisma.glAccount.create({
      data: {
        companyId,
        propertyId,
        parentId: data.parentId || null,
        departmentCenterId,
        costCenterId,
        code,
        name: data.name,
        accountType: data.accountType,
        accountSubtype: data.accountSubtype || null,
        normalBalance: data.normalBalance,
        isControl: data.isControl || false,
        description: data.description || null,
        sortOrder: data.sortOrder || 0,
      },
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async updateAccount(id: string, companyId: string, data: any) {
    await ensurePropertySetupScope();

    const current = await prisma.glAccount.findFirst({
      where: { id, companyId },
      include: { _count: { select: { journalLines: true } } },
    });
    if (!current) throw AppError.notFound('Account');

    const [invoiceCodes, journalLineByCodeCount] = await Promise.all([
      this.getInvoiceUsedAccountCodes(companyId, current.propertyId),
      prisma.journalEntryLine.count({
        where: {
          account: {
            companyId,
            ...(current.propertyId ? { propertyId: current.propertyId } : {}),
            code: { equals: current.code.trim(), mode: 'insensitive' },
          },
        },
      }),
    ]);

    const hasJournal = (current._count?.journalLines ?? 0) > 0 || journalLineByCodeCount > 0;
    const hasInvoice = invoiceCodes.has(current.code.trim().toLowerCase());
    if (hasJournal || hasInvoice) {
      const reasons = [
        hasInvoice ? 'Invoice' : null,
        hasJournal ? 'Journal Entry' : null,
      ]
        .filter(Boolean)
        .join(' / ');
      throw AppError.badRequest(
        `Cannot edit account "${current.code}" because ${reasons} already exists. View mode only.`,
      );
    }

    const nextCode = data.code !== undefined ? data.code.trim() : current.code;
    const targetPropertyId =
      data.propertyId !== undefined ? (data.propertyId || null) : current.propertyId;
    const nextDepartmentCenterId =
      data.departmentCenterId !== undefined ? (data.departmentCenterId || null) : current.departmentCenterId;
    const nextCostCenterId =
      data.costCenterId !== undefined ? (data.costCenterId || null) : current.costCenterId;
    const nextParentId =
      data.parentId !== undefined ? (data.parentId || null) : current.parentId;

    if (nextParentId === id) {
      throw AppError.badRequest('An account cannot be its own parent account');
    }

    const duplicate = await prisma.glAccount.findFirst({
      where: {
        companyId,
        propertyId: targetPropertyId,
        id: { not: id },
        code: { equals: nextCode, mode: 'insensitive' },
        departmentCenterId: nextDepartmentCenterId,
        costCenterId: nextCostCenterId,
      },
    });
    if (duplicate) {
      throw AppError.conflict(
        'A record with this Account Code, Department, and Cost Center already exists',
      );
    }

    return prisma.glAccount.update({
      where: { id },
      data: {
        ...(data.propertyId !== undefined ? { propertyId: targetPropertyId } : {}),
        ...(data.code !== undefined ? { code: nextCode } : {}),
        ...(data.parentId !== undefined ? { parentId: nextParentId } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.departmentCenterId !== undefined ? { departmentCenterId: nextDepartmentCenterId } : {}),
        ...(data.costCenterId !== undefined ? { costCenterId: nextCostCenterId } : {}),
        ...(data.accountType !== undefined ? { accountType: data.accountType } : {}),
        ...(data.accountSubtype !== undefined ? { accountSubtype: data.accountSubtype } : {}),
        ...(data.normalBalance !== undefined ? { normalBalance: data.normalBalance } : {}),
        ...(data.isControl !== undefined ? { isControl: data.isControl } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      },
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
    });
  }

  // ── Fiscal Periods ──────────────────────────

}

export const glSetupService = new GlSetupService();
