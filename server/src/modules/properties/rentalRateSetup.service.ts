import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';

export const VALID_UNIT_LEVELS = ['Level A', 'Level B', 'Level C'] as const;
export type UnitLevelValue = (typeof VALID_UNIT_LEVELS)[number];

export const VALID_C_METHODS = ['fixed', 'per_sqft'] as const;
export type CMethodValue = (typeof VALID_C_METHODS)[number];

let rentalRateHistoryTablePromise: Promise<void> | null = null;

async function ensureRentalRateHistoryTable(): Promise<void> {
  if (!rentalRateHistoryTablePromise) {
    rentalRateHistoryTablePromise = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "rental_rate_setup_history" (
          "id" UUID NOT NULL DEFAULT gen_random_uuid(),
          "company_id" UUID NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
          "property_id" UUID NOT NULL REFERENCES "properties"("id") ON DELETE CASCADE,
          "rental_rate_setup_id" UUID REFERENCES "rental_rate_setups"("id") ON DELETE SET NULL,
          "rate_code" VARCHAR(50) NOT NULL,
          "unit_type" VARCHAR(50) NOT NULL,
          "floor_number" SMALLINT NOT NULL,
          "floor_label" VARCHAR(50),
          "unit_level" VARCHAR(30),
          "old_c_method" VARCHAR(20),
          "new_c_method" VARCHAR(20),
          "old_rate" DECIMAL(15, 2),
          "new_rate" DECIMAL(15, 2),
          "action" VARCHAR(30) NOT NULL,
          "changed_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
          "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "rental_rate_setup_history_pkey" PRIMARY KEY ("id")
        )
      `);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "rental_rate_setup_history" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "rental_rate_setup_history_company_id_idx" ON "rental_rate_setup_history"("company_id")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "rental_rate_setup_history_property_id_idx" ON "rental_rate_setup_history"("property_id")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "rental_rate_setup_history_setup_id_idx" ON "rental_rate_setup_history"("rental_rate_setup_id")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "rental_rate_setup_history_property_rate_code_idx" ON "rental_rate_setup_history"("property_id", "rate_code")`,
      );
      await prisma.$executeRawUnsafe(`
        INSERT INTO "rental_rate_setup_history" (
          "id",
          "company_id",
          "property_id",
          "rental_rate_setup_id",
          "rate_code",
          "unit_type",
          "floor_number",
          "floor_label",
          "unit_level",
          "old_c_method",
          "new_c_method",
          "old_rate",
          "new_rate",
          "action",
          "changed_at"
        )
        SELECT
          gen_random_uuid(),
          rr."company_id",
          rr."property_id",
          rr."id",
          rr."rate_code",
          rr."unit_type",
          rr."floor_number",
          rr."floor_label",
          rr."unit_level",
          NULL,
          rr."c_method",
          NULL,
          rr."rate",
          'create',
          rr."created_at"
        FROM "rental_rate_setups" rr
        WHERE NOT EXISTS (
          SELECT 1 FROM "rental_rate_setup_history" h
          WHERE h."rental_rate_setup_id" = rr."id"
        )
      `);
    })().catch((err) => {
      logger.warn('[RentalRateSetup] Could not ensure rental_rate_setup_history table:', err);
      rentalRateHistoryTablePromise = null;
    });
  }
  return rentalRateHistoryTablePromise;
}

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

  private async recordHistory(params: {
    companyId: string;
    propertyId: string;
    rentalRateSetupId: string | null;
    rateCode: string;
    unitType: string;
    floorNumber: number;
    floorLabel: string | null;
    unitLevel: string | null;
    oldCMethod: string | null;
    newCMethod: string | null;
    oldRate: unknown;
    newRate: unknown;
    action: 'create' | 'update';
    changedBy?: string | null;
  }): Promise<void> {
    await ensureRentalRateHistoryTable();
    const oldRateNum = params.oldRate !== null && params.oldRate !== undefined ? Number(params.oldRate) : null;
    const newRateNum = params.newRate !== null && params.newRate !== undefined ? Number(params.newRate) : null;
    await prisma.$executeRaw`
      INSERT INTO "rental_rate_setup_history" (
        "id",
        "company_id",
        "property_id",
        "rental_rate_setup_id",
        "rate_code",
        "unit_type",
        "floor_number",
        "floor_label",
        "unit_level",
        "old_c_method",
        "new_c_method",
        "old_rate",
        "new_rate",
        "action",
        "changed_by"
      ) VALUES (
        gen_random_uuid(),
        ${params.companyId}::uuid,
        ${params.propertyId}::uuid,
        ${params.rentalRateSetupId}::uuid,
        ${params.rateCode},
        ${params.unitType},
        ${params.floorNumber}::smallint,
        ${params.floorLabel},
        ${params.unitLevel},
        ${params.oldCMethod},
        ${params.newCMethod},
        ${oldRateNum},
        ${newRateNum},
        ${params.action},
        ${params.changedBy || null}::uuid
      )
    `;
  }

  async getHistory(
    companyId: string,
    query: { propertyId?: string; rentalRateSetupId?: string; rateCode?: string } = {},
  ) {
    await ensureRentalRateHistoryTable();
    const conditions: string[] = [`h."company_id" = $1::uuid`];
    const values: unknown[] = [companyId];

    if (query.propertyId) {
      values.push(query.propertyId);
      conditions.push(`h."property_id" = $${values.length}::uuid`);
    }
    if (query.rentalRateSetupId) {
      values.push(query.rentalRateSetupId);
      conditions.push(`h."rental_rate_setup_id" = $${values.length}::uuid`);
    }
    if (query.rateCode) {
      values.push(query.rateCode.trim());
      conditions.push(`LOWER(h."rate_code") = LOWER($${values.length})`);
    }

    const [rows, unitTypes, floorSetups] = await Promise.all([
      prisma.$queryRawUnsafe<Array<{
        id: string;
        company_id: string;
        property_id: string;
        rental_rate_setup_id: string | null;
        rate_code: string;
        unit_type: string;
        floor_number: number;
        floor_label: string | null;
        unit_level: string | null;
        old_c_method: string | null;
        new_c_method: string | null;
        old_rate: string | number | null;
        new_rate: string | number | null;
        action: string;
        changed_by: string | null;
        changed_at: Date;
        user_id: string | null;
        user_email: string | null;
        first_name: string | null;
        last_name: string | null;
      }>>(
        `SELECT
          h."id",
          h."company_id",
          h."property_id",
          h."rental_rate_setup_id",
          h."rate_code",
          h."unit_type",
          h."floor_number",
          h."floor_label",
          h."unit_level",
          h."old_c_method",
          h."new_c_method",
          h."old_rate"::text AS "old_rate",
          h."new_rate"::text AS "new_rate",
          h."action",
          h."changed_by",
          h."changed_at",
          u."id" AS "user_id",
          u."email" AS "user_email",
          up."first_name",
          up."last_name"
        FROM "rental_rate_setup_history" h
        LEFT JOIN "users" u ON u."id" = h."changed_by"
        LEFT JOIN "user_profiles" up ON up."user_id" = u."id"
        WHERE ${conditions.join(' AND ')}
        ORDER BY h."changed_at" DESC`,
        ...values,
      ),
      prisma.unitType.findMany({ select: { code: true, name: true } }),
      prisma.floorSetup.findMany({
        where: {
          companyId,
          isActive: true,
          ...(query.propertyId ? { propertyId: query.propertyId } : {}),
        },
        select: { propertyId: true, floorNumber: true, floorLabel: true },
      }),
    ]);

    const unitTypeNameMap = new Map(unitTypes.map((t) => [t.code, t.name]));
    const floorLabelMap = new Map(
      floorSetups.map((f) => [`${f.propertyId}|${f.floorNumber}`, f.floorLabel]),
    );

    return rows.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      propertyId: r.property_id,
      rentalRateSetupId: r.rental_rate_setup_id,
      rateCode: r.rate_code,
      unitType: r.unit_type,
      unitTypeName: unitTypeNameMap.get(r.unit_type) ?? r.unit_type.replace(/_/g, ' '),
      floorNumber: Number(r.floor_number),
      floorLabel: floorLabelMap.get(`${r.property_id}|${r.floor_number}`) ?? r.floor_label ?? `Floor ${r.floor_number}`,
      unitLevel: r.unit_level,
      oldCMethod: r.old_c_method,
      newCMethod: r.new_c_method,
      oldRate: r.old_rate !== null ? Number(r.old_rate) : null,
      newRate: r.new_rate !== null ? Number(r.new_rate) : null,
      action: r.action,
      changedBy: r.changed_by,
      changedAt: r.changed_at,
      changedByUser: r.user_id
        ? {
            id: r.user_id,
            email: r.user_email || '',
            profile: (r.first_name || r.last_name)
              ? { firstName: r.first_name || '', lastName: r.last_name || '' }
              : null,
          }
        : null,
    }));
  }

  async create(companyId: string, dto: Record<string, unknown>, changedBy?: string | null) {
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

    await this.recordHistory({
      companyId,
      propertyId,
      rentalRateSetupId: record.id,
      rateCode,
      unitType,
      floorNumber,
      floorLabel,
      unitLevel,
      oldCMethod: null,
      newCMethod: cMethod,
      oldRate: null,
      newRate: roundedRate,
      action: 'create',
      changedBy,
    }).catch((err) => logger.warn('[RentalRateSetup] History insert failed on create:', err));

    return {
      ...record,
      rate: Number(record.rate),
      floorLabel,
      unitTypeName: unitTypeRow?.name ?? unitType.replace(/_/g, ' '),
      matchingUnitCount,
      updatedUnitsCount,
    };
  }

  async update(id: string, companyId: string, dto: Record<string, unknown>, changedBy?: string | null) {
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

    await this.recordHistory({
      companyId,
      propertyId,
      rentalRateSetupId: record.id,
      rateCode,
      unitType,
      floorNumber,
      floorLabel,
      unitLevel,
      oldCMethod: existing.cMethod,
      newCMethod: cMethod,
      oldRate: Number(existing.rate),
      newRate: roundedRate,
      action: 'update',
      changedBy,
    }).catch((err) => logger.warn('[RentalRateSetup] History insert failed on update:', err));

    return {
      ...record,
      rate: Number(record.rate),
      floorLabel,
      unitTypeName: unitTypeRow?.name ?? unitType.replace(/_/g, ' '),
      matchingUnitCount,
      updatedUnitsCount,
    };
  }
}

export const rentalRateSetupService = new RentalRateSetupService();
