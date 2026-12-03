import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';

export const VALID_UNIT_LEVELS = ['Level A', 'Level B', 'Level C'] as const;
export type UnitLevelValue = (typeof VALID_UNIT_LEVELS)[number];

export const VALID_C_METHODS = ['fixed', 'per_sqft'] as const;
export type CMethodValue = (typeof VALID_C_METHODS)[number];

export function normalizeUnitLevel(raw: unknown): UnitLevelValue | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-') return null;
  const matched = VALID_UNIT_LEVELS.find((lvl) => lvl.toLowerCase() === trimmed.toLowerCase());
  if (!matched) {
    throw new AppError(
      400,
      'INVALID_UNIT_LEVEL',
      'Unit-Level must be Level A, Level B, Level C, or - (No Level)',
    );
  }
  return matched;
}

export function normalizeCMethod(raw: unknown): CMethodValue {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'fixed') return 'fixed';
  if (s === 'per_sqft' || s === 'persqft' || s === 'per sqft') return 'per_sqft';
  throw new AppError(400, 'INVALID_C_METHOD', 'Calculation must be Fixed or Per SqFt');
}

function makeMatchKey(propertyId: string, floorNumber: number | null, unitType: string, unitLevel: string | null) {
  return `${propertyId}|${floorNumber ?? ''}|${unitType}|${unitLevel ?? ''}`;
}

export class RentalRateSetupService {
  async findAll(companyId: string, query: { propertyId?: string }) {
    const where: Record<string, unknown> = {
      companyId,
      isActive: true,
    };
    if (query.propertyId) where.propertyId = query.propertyId;

    const [rows, floorSetups, unitTypes, unitGroups] = await Promise.all([
      prisma.rentalRateSetup.findMany({
        where,
        orderBy: [{ floorNumber: 'asc' }, { rateCode: 'asc' }],
      }),
      prisma.floorSetup.findMany({
        where: {
          companyId,
          isActive: true,
          ...(query.propertyId ? { propertyId: query.propertyId } : {}),
        },
        select: { propertyId: true, floorNumber: true, floorLabel: true },
      }),
      prisma.unitType.findMany({
        select: { code: true, name: true },
      }),
      prisma.unit.groupBy({
        by: ['propertyId', 'floorNumber', 'unitType', 'unitLevel'],
        where: {
          companyId,
          ...(query.propertyId ? { propertyId: query.propertyId } : {}),
          deletedAt: null,
        },
        _count: true,
      }),
    ]);

    const floorLabelMap = new Map(
      floorSetups.map((f) => [`${f.propertyId}|${f.floorNumber}`, f.floorLabel]),
    );
    const unitTypeNameMap = new Map(unitTypes.map((t) => [t.code, t.name]));
    const countMap = new Map<string, number>();
    for (const g of unitGroups) {
      countMap.set(
        makeMatchKey(g.propertyId, g.floorNumber, g.unitType, g.unitLevel ?? null),
        g._count,
      );
    }

    return rows.map((r) => ({
      ...r,
      rate: Number(r.rate),
      floorLabel: floorLabelMap.get(`${r.propertyId}|${r.floorNumber}`) ?? r.floorLabel ?? `Floor ${r.floorNumber}`,
      unitTypeName: unitTypeNameMap.get(r.unitType) ?? r.unitType.replace(/_/g, ' '),
      matchingUnitCount: countMap.get(makeMatchKey(r.propertyId, r.floorNumber, r.unitType, r.unitLevel ?? null)) ?? 0,
    }));
  }

  async countMatchingUnits(
    companyId: string,
    params: { propertyId: string; floorNumber: number; unitType: string; unitLevel?: string | null },
  ) {
    const propertyId = String(params.propertyId || '').trim();
    const floorNumber = Number(params.floorNumber);
    const unitType = String(params.unitType || '').trim();
    const unitLevel = normalizeUnitLevel(params.unitLevel);

    if (!propertyId || !Number.isInteger(floorNumber) || floorNumber < 1 || !unitType) {
      return { count: 0 };
    }

    const count = await prisma.unit.count({
      where: {
        companyId,
        propertyId,
        floorNumber,
        unitType,
        unitLevel,
        deletedAt: null,
      },
    });

    return { count };
  }

  async findMatchingRate(
    propertyId: string,
    floorNumber: number,
    unitType: string,
    unitLevel?: string | null,
  ) {
    const normalizedLevel = normalizeUnitLevel(unitLevel);
    return prisma.rentalRateSetup.findFirst({
      where: {
        propertyId,
        floorNumber,
        unitType,
        unitLevel: normalizedLevel,
        isActive: true,
      },
    });
  }

  async create(companyId: string, dto: Record<string, unknown>) {
    const propertyId = String(dto.propertyId || '').trim();
    const rateCode = String(dto.rateCode || '').trim();
    const unitType = String(dto.unitType || '').trim();
    const floorNumber = Number(dto.floorNumber);
    const unitLevel = normalizeUnitLevel(dto.unitLevel);
    const cMethod = normalizeCMethod(dto.cMethod);
    const rateNum = Number(dto.rate);
    const applyToExistingUnits = dto.applyToExistingUnits !== false;

    if (!propertyId) throw new AppError(400, 'PROPERTY_REQUIRED', 'Property is required');
    if (!rateCode) throw new AppError(400, 'RATE_CODE_REQUIRED', 'Rate Code is required');
    if (rateCode.length > 50) throw new AppError(400, 'RATE_CODE_TOO_LONG', 'Rate Code cannot exceed 50 characters');
    if (!unitType) throw new AppError(400, 'UNIT_TYPE_REQUIRED', 'Unit Type is required');
    if (!Number.isInteger(floorNumber) || floorNumber < 1) {
      throw new AppError(400, 'FLOOR_REQUIRED', 'Floor is required');
    }
    if (!Number.isFinite(rateNum) || rateNum < 0) {
      throw new AppError(400, 'RATE_INVALID', 'Rate must be a valid non-negative number');
    }

    const property = await prisma.property.findFirst({ where: { id: propertyId, companyId } });
    if (!property) throw AppError.notFound('Property');
    if (property.totalFloors && floorNumber > property.totalFloors) {
      throw new AppError(
        400,
        'FLOOR_OUT_OF_RANGE',
        `Floor cannot exceed the property's total floors (${property.totalFloors})`,
      );
    }

    const dupCode = await prisma.rentalRateSetup.findFirst({
      where: {
        propertyId,
        rateCode: { equals: rateCode, mode: 'insensitive' },
        isActive: true,
      },
    });
    if (dupCode) {
      throw new AppError(409, 'RATE_CODE_TAKEN', `Rate Code "${rateCode}" already exists for this property`);
    }

    const dupMatch = await prisma.rentalRateSetup.findFirst({
      where: {
        propertyId,
        floorNumber,
        unitType,
        unitLevel,
        isActive: true,
      },
    });
    if (dupMatch) {
      throw new AppError(
        409,
        'RENTAL_RATE_DUPLICATE',
        `A rental rate (${dupMatch.rateCode}) already exists for this Floor, Unit Type, and Unit-Level`,
      );
    }

    const [floorSetup, unitTypeRow] = await Promise.all([
      prisma.floorSetup.findFirst({
        where: { propertyId, floorNumber, isActive: true },
        select: { floorLabel: true },
      }),
      prisma.unitType.findFirst({
        where: { code: unitType },
        select: { name: true },
      }),
    ]);
    const floorLabel = floorSetup?.floorLabel ?? `Floor ${floorNumber}`;
    const roundedRate = Math.round(rateNum * 100) / 100;

    const { record, updatedUnitsCount } = await prisma.$transaction(async (tx) => {
      const created = await tx.rentalRateSetup.create({
        data: {
          companyId,
          propertyId,
          rateCode,
          unitType,
          floorNumber,
          floorLabel,
          unitLevel,
          cMethod,
          rate: roundedRate,
        },
      });

      let updatedCount = 0;
      if (applyToExistingUnits) {
        const res = await tx.unit.updateMany({
          where: {
            companyId,
            propertyId,
            floorNumber,
            unitType,
            unitLevel,
            deletedAt: null,
          },
          data: {
            calculationOn: cMethod,
            rate: roundedRate,
          },
        });
        updatedCount = res.count;
      }

      return { record: created, updatedUnitsCount: updatedCount };
    });

    const matchingUnitCount = await prisma.unit.count({
      where: { companyId, propertyId, floorNumber, unitType, unitLevel, deletedAt: null },
    });

    return {
      ...record,
      rate: Number(record.rate),
      floorLabel,
      unitTypeName: unitTypeRow?.name ?? unitType.replace(/_/g, ' '),
      matchingUnitCount,
      updatedUnitsCount,
    };
  }

  async update(id: string, companyId: string, dto: Record<string, unknown>) {
    const existing = await prisma.rentalRateSetup.findFirst({ where: { id, companyId } });
    if (!existing) throw AppError.notFound('Rental rate setup');

    const propertyId = existing.propertyId;
    if (
      dto.rateCode !== undefined &&
      String(dto.rateCode).trim().toLowerCase() !== existing.rateCode.toLowerCase()
    ) {
      throw new AppError(400, 'RATE_CODE_IMMUTABLE', 'Rate Code cannot be edited');
    }
    const rateCode = existing.rateCode;
    const unitType = dto.unitType !== undefined ? String(dto.unitType || '').trim() : existing.unitType;
    const floorNumber = dto.floorNumber !== undefined ? Number(dto.floorNumber) : existing.floorNumber;
    const unitLevel = dto.unitLevel !== undefined ? normalizeUnitLevel(dto.unitLevel) : (existing.unitLevel as UnitLevelValue | null);
    const cMethod = dto.cMethod !== undefined ? normalizeCMethod(dto.cMethod) : normalizeCMethod(existing.cMethod);
    const rateNum = dto.rate !== undefined ? Number(dto.rate) : Number(existing.rate);
    const applyToExistingUnits = dto.applyToExistingUnits !== false;

    if (!rateCode) throw new AppError(400, 'RATE_CODE_REQUIRED', 'Rate Code is required');
    if (rateCode.length > 50) throw new AppError(400, 'RATE_CODE_TOO_LONG', 'Rate Code cannot exceed 50 characters');
    if (!unitType) throw new AppError(400, 'UNIT_TYPE_REQUIRED', 'Unit Type is required');
    if (!Number.isInteger(floorNumber) || floorNumber < 1) {
      throw new AppError(400, 'FLOOR_REQUIRED', 'Floor is required');
    }
    if (!Number.isFinite(rateNum) || rateNum < 0) {
      throw new AppError(400, 'RATE_INVALID', 'Rate must be a valid non-negative number');
    }

    const property = await prisma.property.findFirst({ where: { id: propertyId, companyId } });
    if (property?.totalFloors && floorNumber > property.totalFloors) {
      throw new AppError(
        400,
        'FLOOR_OUT_OF_RANGE',
        `Floor cannot exceed the property's total floors (${property.totalFloors})`,
      );
    }

    const dupCode = await prisma.rentalRateSetup.findFirst({
      where: {
        propertyId,
        rateCode: { equals: rateCode, mode: 'insensitive' },
        isActive: true,
        id: { not: id },
      },
    });
    if (dupCode) {
      throw new AppError(409, 'RATE_CODE_TAKEN', `Rate Code "${rateCode}" already exists for this property`);
    }

    const dupMatch = await prisma.rentalRateSetup.findFirst({
      where: {
        propertyId,
        floorNumber,
        unitType,
        unitLevel,
        isActive: true,
        id: { not: id },
      },
    });
    if (dupMatch) {
      throw new AppError(
        409,
        'RENTAL_RATE_DUPLICATE',
        `A rental rate (${dupMatch.rateCode}) already exists for this Floor, Unit Type, and Unit-Level`,
      );
    }

    const [floorSetup, unitTypeRow] = await Promise.all([
      prisma.floorSetup.findFirst({
        where: { propertyId, floorNumber, isActive: true },
        select: { floorLabel: true },
      }),
      prisma.unitType.findFirst({
        where: { code: unitType },
        select: { name: true },
      }),
    ]);
    const floorLabel = floorSetup?.floorLabel ?? `Floor ${floorNumber}`;
    const roundedRate = Math.round(rateNum * 100) / 100;

    const { record, updatedUnitsCount } = await prisma.$transaction(async (tx) => {
      const updated = await tx.rentalRateSetup.update({
        where: { id },
        data: {
          rateCode,
          unitType,
          floorNumber,
          floorLabel,
          unitLevel,
          cMethod,
          rate: roundedRate,
        },
      });

      let updatedCount = 0;
      if (applyToExistingUnits) {
        const res = await tx.unit.updateMany({
          where: {
            companyId,
            propertyId,
            floorNumber,
            unitType,
            unitLevel,
            deletedAt: null,
          },
          data: {
            calculationOn: cMethod,
            rate: roundedRate,
          },
        });
        updatedCount = res.count;
      }

      return { record: updated, updatedUnitsCount: updatedCount };
    });

    const matchingUnitCount = await prisma.unit.count({
      where: { companyId, propertyId, floorNumber, unitType, unitLevel, deletedAt: null },
    });

    return {
      ...record,
      rate: Number(record.rate),
      floorLabel,
      unitTypeName: unitTypeRow?.name ?? unitType.replace(/_/g, ' '),
      matchingUnitCount,
      updatedUnitsCount,
    };
  }

  async delete(id: string, companyId: string) {
    const existing = await prisma.rentalRateSetup.findFirst({ where: { id, companyId } });
    if (!existing) throw AppError.notFound('Rental rate setup');
    await prisma.rentalRateSetup.delete({ where: { id } });
  }
}

export const rentalRateSetupService = new RentalRateSetupService();
