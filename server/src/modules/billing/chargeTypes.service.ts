import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { ensurePropertySetupScope, resolveEffectivePropertyId } from '../../common/propertySetupScope';
import { isAccountingIntegrationActive } from '../integrations/v6Status.helper';

const chargeTypeInclude = {
  departmentCenter: { select: { id: true, code: true, name: true } },
  costCenter: { select: { id: true, code: true, name: true } },
};

export const METER_MAINTENANCE_CHARGE_CODE = 'METER_MAINTENANCE';

export class ChargeTypesService {
  private async assertCodeAvailable(
    companyId: string,
    propertyId: string | null,
    code: string,
    excludeId?: string,
  ) {
    const duplicate = await prisma.chargeType.findFirst({
      where: {
        OR: [
          { companyId: null },
          { companyId, isSystem: true, propertyId: null },
          ...(propertyId ? [{ companyId, propertyId }] : [{ companyId }]),
        ],
        code: { equals: code, mode: 'insensitive' },
        isActive: true,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (duplicate) {
      throw new AppError(409, 'CODE_TAKEN', `Charge type code "${code}" already exists`);
    }
  }

  async findAll(companyId: string, filters?: { propertyId?: string; floorNumber?: number }) {
    await ensurePropertySetupScope();
    const propertyId = filters?.propertyId?.trim() || undefined;
    const floorNumber = filters?.floorNumber;

    const where: any = {
      OR: [
        { companyId: null }, // system-wide
        { companyId, isSystem: true, propertyId: null }, // company-level system defaults
        ...(propertyId ? [{ companyId, propertyId }] : [{ companyId }]),
      ],
      isActive: true,
      NOT: {
        code: { in: ['SECURITY_DEPOSIT', 'security_deposit'] },
      },
    };

    if (floorNumber !== undefined) {
      where.AND = [
        {
          OR: [
            {
              unitCharges: {
                some: {
                  unit: {
                    companyId,
                    deletedAt: null,
                    ...(propertyId ? { propertyId } : {}),
                    floorNumber,
                  },
                },
              },
            },
            {
              billingSchedules: {
                some: {
                  companyId,
                  ...(propertyId ? { propertyId } : {}),
                  unit: {
                    deletedAt: null,
                    floorNumber,
                  },
                },
              },
            },
            {
              meterSetups: {
                some: {
                  companyId,
                  isActive: true,
                  ...(propertyId ? { propertyId } : {}),
                  floor: {
                    floorNumber,
                  },
                },
              },
            },
          ],
        },
      ];
    }

    return prisma.chargeType.findMany({
      where,
      include: chargeTypeInclude,
      orderBy: [{ isSystem: 'desc' }, { category: 'asc' }, { name: 'asc' }],
    });
  }

  async create(companyId: string, dto: Record<string, unknown>) {
    await ensurePropertySetupScope();
    const code = ((dto.code as string) || '').trim();
    const propertyId = await resolveEffectivePropertyId(
      companyId,
      (dto.propertyId as string | null | undefined) ?? undefined,
    );

    if (code) {
      await this.assertCodeAvailable(companyId, propertyId, code);
    }

    if (await isAccountingIntegrationActive(companyId, propertyId)) {
      if (
        !((dto.glAccountCode as string) || '').trim() ||
        !((dto.departmentCenterId as string) || '').trim() ||
        !((dto.costCenterId as string) || '').trim()
      ) {
        throw AppError.validation('GL Account, Department, and Cost Center are required');
      }
    }

    return prisma.chargeType.create({
      data: {
        companyId,
        propertyId,
        code,
        name: dto.name as string,
        category: dto.category as string,
        glAccountCode: (dto.glAccountCode as string) || null,
        departmentCenterId: (dto.departmentCenterId as string) || null,
        costCenterId: (dto.costCenterId as string) || null,
        isTaxable: (dto.isTaxable as boolean) || false,
        taxRate: (dto.taxRate as number) || 0,
        isSystem: false,
      },
      include: chargeTypeInclude,
    });
  }

  async update(id: string, companyId: string, dto: Record<string, unknown>) {
    await ensurePropertySetupScope();
    // Scoped to companyId, so a system charge type (companyId: null, shared
    // across every company) never matches here and can't be edited this way.
    const chargeType = await prisma.chargeType.findFirst({ where: { id, companyId } });
    if (!chargeType) throw AppError.notFound('Charge type');

    const targetPropertyId =
      dto.propertyId !== undefined ? ((dto.propertyId as string) || null) : chargeType.propertyId;

    if (
      (dto.glAccountCode !== undefined || dto.departmentCenterId !== undefined || dto.costCenterId !== undefined) &&
      (await isAccountingIntegrationActive(companyId, targetPropertyId))
    ) {
      const nextGl = dto.glAccountCode !== undefined ? ((dto.glAccountCode as string) || '').trim() : (chargeType.glAccountCode || '').trim();
      const nextDept = dto.departmentCenterId !== undefined ? ((dto.departmentCenterId as string) || '').trim() : (chargeType.departmentCenterId || '').trim();
      const nextCc = dto.costCenterId !== undefined ? ((dto.costCenterId as string) || '').trim() : (chargeType.costCenterId || '').trim();
      if (!nextGl || !nextDept || !nextCc) {
        throw AppError.validation('GL Account, Department, and Cost Center are required');
      }
    }

    const updateData: Record<string, unknown> = {};
    if (dto.code !== undefined) {
      const code = ((dto.code as string) || '').trim();
      if (code) {
        await this.assertCodeAvailable(companyId, targetPropertyId, code, id);
      }
      updateData.code = code;
    }
    if (dto.propertyId !== undefined) updateData.propertyId = targetPropertyId;
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.category !== undefined) updateData.category = dto.category;
    if (dto.glAccountCode !== undefined) updateData.glAccountCode = dto.glAccountCode || null;
    if (dto.departmentCenterId !== undefined) updateData.departmentCenterId = dto.departmentCenterId || null;
    if (dto.costCenterId !== undefined) updateData.costCenterId = dto.costCenterId || null;
    if (dto.isTaxable !== undefined) updateData.isTaxable = dto.isTaxable;
    if (dto.taxRate !== undefined) {
      // Use the existing record's isTaxable when not included in the current DTO
      // to avoid incorrectly applying a rate to a non-taxable charge type.
      const effectiveIsTaxable = dto.isTaxable !== undefined ? dto.isTaxable : chargeType.isTaxable;
      updateData.taxRate = effectiveIsTaxable === false ? 0 : dto.taxRate;
    }
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

    const updated = await prisma.chargeType.update({ where: { id }, data: updateData, include: chargeTypeInclude });

    if (dto.departmentCenterId !== undefined || dto.costCenterId !== undefined) {
      await prisma.billingSchedule.updateMany({
        where: {
          companyId,
          chargeTypeId: id,
          status: { in: ['draft', 'active', 'confirmed', 'paused'] },
        },
        data: {
          departmentCenterId: updated.departmentCenterId ?? null,
          costCenterId: updated.costCenterId ?? null,
        },
      });
    }

    return updated;
  }

  /**
   * Resolves (or auto-creates) the property-scoped `METER_MAINTENANCE` ChargeType
   * used for GL credit splitting on meter maintenance fees and 0-usage meter billing.
   * Inherits GL account & centers from the property's existing `MAINTENANCE` ChargeType when present.
   */
  async ensureMeterMaintenanceChargeType(companyId: string, propertyId: string) {
    await ensurePropertySetupScope();
    const existing = await prisma.chargeType.findFirst({
      where: {
        companyId,
        propertyId,
        code: { equals: METER_MAINTENANCE_CHARGE_CODE, mode: 'insensitive' },
      },
      include: chargeTypeInclude,
    });
    if (existing) {
      if (!existing.isActive) {
        return prisma.chargeType.update({
          where: { id: existing.id },
          data: { isActive: true },
          include: chargeTypeInclude,
        });
      }
      return existing;
    }

    const maintenanceFallback = await prisma.chargeType.findFirst({
      where: {
        companyId,
        propertyId,
        isActive: true,
        code: { equals: 'MAINTENANCE', mode: 'insensitive' },
      },
      select: {
        glAccountCode: true,
        departmentCenterId: true,
        costCenterId: true,
      },
    });

    try {
      return await prisma.chargeType.create({
        data: {
          companyId,
          propertyId,
          code: METER_MAINTENANCE_CHARGE_CODE,
          name: 'Meter Maintenance Fee',
          category: 'utility',
          glAccountCode: maintenanceFallback?.glAccountCode || null,
          departmentCenterId: maintenanceFallback?.departmentCenterId || null,
          costCenterId: maintenanceFallback?.costCenterId || null,
          isTaxable: false,
          taxRate: 0,
          isSystem: false,
          isActive: true,
        },
        include: chargeTypeInclude,
      });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { code?: string };
      if (_errObj.code === 'P2002') {
        const retry = await prisma.chargeType.findFirst({
          where: {
            companyId,
            propertyId,
            code: { equals: METER_MAINTENANCE_CHARGE_CODE, mode: 'insensitive' },
          },
          include: chargeTypeInclude,
        });
        if (retry) return retry;
      }
      throw err;
    }
  }

  async getReport(
    companyId: string,
    filters?: {
      propertyId?: string;
      floorNumber?: number;
      category?: string;
      chargeTypeId?: string;
      taxStatus?: string;
      status?: string;
    },
  ) {
    await ensurePropertySetupScope();
    const propertyId = filters?.propertyId?.trim() || undefined;
    const floorNumber = filters?.floorNumber;
    const category = filters?.category?.trim() || undefined;
    const chargeTypeId = filters?.chargeTypeId?.trim() || undefined;
    const taxStatus = filters?.taxStatus?.trim() || undefined;
    const status = filters?.status?.trim() || undefined;

    const where: any = {
      OR: [
        { companyId: null },
        { companyId, isSystem: true, propertyId: null },
        ...(propertyId ? [{ companyId, propertyId }] : [{ companyId }]),
      ],
      NOT: {
        code: { in: ['SECURITY_DEPOSIT', 'security_deposit'] },
      },
    };

    if (status === 'inactive') where.isActive = false;
    else if (status === 'all') { /* include active & inactive */ }
    else where.isActive = true;

    if (category) where.category = category;
    if (chargeTypeId) where.id = chargeTypeId;
    if (taxStatus === 'taxable') where.isTaxable = true;
    else if (taxStatus === 'non_taxable') where.isTaxable = false;

    const [chargeTypes, floorSetups] = await Promise.all([
      prisma.chargeType.findMany({
        where,
        include: {
          ...chargeTypeInclude,
          property: { select: { id: true, name: true } },
          unitCharges: {
            where: {
              unit: {
                companyId,
                deletedAt: null,
                ...(propertyId ? { propertyId } : {}),
                ...(floorNumber !== undefined ? { floorNumber } : {}),
              },
            },
            select: {
              unitId: true,
              unit: {
                select: {
                  floorNumber: true,
                  floorLabel: true,
                  propertyId: true,
                  property: { select: { id: true, name: true } },
                },
              },
            },
          },
          billingSchedules: {
            where: {
              companyId,
              ...(propertyId ? { propertyId } : {}),
              ...(floorNumber !== undefined
                ? { unit: { deletedAt: null, floorNumber } }
                : { unit: { deletedAt: null } }),
            },
            select: {
              id: true,
              unitId: true,
              unit: {
                select: {
                  floorNumber: true,
                  floorLabel: true,
                  propertyId: true,
                  property: { select: { id: true, name: true } },
                },
              },
            },
          },
          meterSetups: {
            where: {
              companyId,
              isActive: true,
              ...(propertyId ? { propertyId } : {}),
              ...(floorNumber !== undefined ? { floor: { floorNumber } } : {}),
            },
            select: {
              id: true,
              propertyId: true,
              property: { select: { id: true, name: true } },
              floor: { select: { floorNumber: true, floorLabel: true } },
            },
          },
        },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
      prisma.floorSetup.findMany({
        where: {
          companyId,
          ...(propertyId ? { propertyId } : {}),
        },
        select: { propertyId: true, floorNumber: true, floorLabel: true },
      }),
    ]);

    const floorLabelMap = new Map<string, string>();
    for (const fs of floorSetups) {
      const label = fs.floorLabel?.trim() || `Floor ${fs.floorNumber}`;
      floorLabelMap.set(`${fs.propertyId}:${fs.floorNumber}`, label);
      if (!floorLabelMap.has(`*:${fs.floorNumber}`)) {
        floorLabelMap.set(`*:${fs.floorNumber}`, label);
      }
    }

    const resolveFloorLabel = (propId: string | null | undefined, fNum: number | null | undefined, fallback?: string | null) => {
      if (fallback && fallback.trim()) return fallback.trim();
      if (fNum == null) return 'Unassigned / General';
      return (
        (propId ? floorLabelMap.get(`${propId}:${fNum}`) : undefined) ||
        floorLabelMap.get(`*:${fNum}`) ||
        `Floor ${fNum}`
      );
    };

    interface Bucket {
      propertyId: string | null;
      propertyName: string;
      floorNumber: number | null;
      floorLabel: string;
      chargeTypeId: string;
      code: string;
      name: string;
      category: string;
      glAccountCode: string | null;
      departmentCode: string | null;
      costCenterCode: string | null;
      isTaxable: boolean;
      taxRate: number;
      isSystem: boolean;
      isActive: boolean;
      unitIds: Set<string>;
      scheduleIds: Set<string>;
      meterIds: Set<string>;
    }

    const buckets = new Map<string, Bucket>();

    const getOrCreateBucket = (
      ct: (typeof chargeTypes)[number],
      propId: string | null,
      propName: string,
      fNum: number | null,
      fLabel: string,
    ) => {
      const key = `${propId || ''}::${fNum ?? 'UNASSIGNED'}::${ct.id}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          propertyId: propId,
          propertyName: propName,
          floorNumber: fNum,
          floorLabel: fLabel,
          chargeTypeId: ct.id,
          code: ct.code,
          name: ct.name,
          category: ct.category,
          glAccountCode: ct.glAccountCode || null,
          departmentCode: ct.departmentCenter?.code || null,
          costCenterCode: ct.costCenter?.code || null,
          isTaxable: ct.isTaxable,
          taxRate: Number(ct.taxRate || 0),
          isSystem: ct.isSystem,
          isActive: ct.isActive,
          unitIds: new Set<string>(),
          scheduleIds: new Set<string>(),
          meterIds: new Set<string>(),
        };
        buckets.set(key, b);
      }
      return b;
    };

    for (const ct of chargeTypes) {
      let linkedAnyFloor = false;

      for (const uc of ct.unitCharges) {
        if (!uc.unit) continue;
        linkedAnyFloor = true;
        const pId = uc.unit.propertyId || ct.propertyId || null;
        const pName = uc.unit.property?.name || ct.property?.name || 'All Properties';
        const fNum = uc.unit.floorNumber ?? null;
        const fLabel = resolveFloorLabel(pId, fNum, uc.unit.floorLabel);
        const bucket = getOrCreateBucket(ct, pId, pName, fNum, fLabel);
        bucket.unitIds.add(uc.unitId);
      }

      for (const bs of ct.billingSchedules) {
        if (!bs.unit) continue;
        linkedAnyFloor = true;
        const pId = bs.unit.propertyId || ct.propertyId || null;
        const pName = bs.unit.property?.name || ct.property?.name || 'All Properties';
        const fNum = bs.unit.floorNumber ?? null;
        const fLabel = resolveFloorLabel(pId, fNum, bs.unit.floorLabel);
        const bucket = getOrCreateBucket(ct, pId, pName, fNum, fLabel);
        if (bs.unitId) bucket.unitIds.add(bs.unitId);
        bucket.scheduleIds.add(bs.id);
      }

      for (const ms of ct.meterSetups) {
        linkedAnyFloor = true;
        const pId = ms.propertyId || ct.propertyId || null;
        const pName = ms.property?.name || ct.property?.name || 'All Properties';
        const fNum = ms.floor?.floorNumber ?? null;
        const fLabel = resolveFloorLabel(pId, fNum, ms.floor?.floorLabel);
        const bucket = getOrCreateBucket(ct, pId, pName, fNum, fLabel);
        bucket.meterIds.add(ms.id);
      }

      // If no specific floor filter is set and this charge type has no floor-level assignments yet,
      // include it under "Unassigned / General" so master list is complete.
      if (!linkedAnyFloor && floorNumber === undefined) {
        const pId = ct.propertyId || null;
        const pName = ct.property?.name || 'All Properties';
        getOrCreateBucket(ct, pId, pName, null, 'Unassigned / General');
      }
    }

    const rows = Array.from(buckets.values())
      .map((b) => ({
        propertyId: b.propertyId,
        propertyName: b.propertyName,
        floorNumber: b.floorNumber,
        floorLabel: b.floorLabel,
        chargeTypeId: b.chargeTypeId,
        code: b.code,
        name: b.name,
        category: b.category,
        glAccountCode: b.glAccountCode,
        departmentCode: b.departmentCode,
        costCenterCode: b.costCenterCode,
        isTaxable: b.isTaxable,
        taxRate: b.taxRate,
        isSystem: b.isSystem,
        isActive: b.isActive,
        unitCount: b.unitIds.size,
        scheduleCount: b.scheduleIds.size,
        meterCount: b.meterIds.size,
        totalCount: b.unitIds.size + b.scheduleIds.size + b.meterIds.size,
      }))
      .sort((a, b) => {
        const fa = a.floorNumber ?? Number.MAX_SAFE_INTEGER;
        const fb = b.floorNumber ?? Number.MAX_SAFE_INTEGER;
        if (fa !== fb) return fa - fb;
        const fl = a.floorLabel.localeCompare(b.floorLabel, undefined, { numeric: true });
        if (fl !== 0) return fl;
        const cat = a.category.localeCompare(b.category);
        if (cat !== 0) return cat;
        return a.name.localeCompare(b.name);
      });

    return rows;
  }
}

export const chargeTypesService = new ChargeTypesService();
