import { randomUUID } from 'node:crypto';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';

export const VALID_CHARGE_UPDATE_TYPES = [
  'amount_fixed',
  'pct_decrease',
  'pct_increase',
  'amount_increase',
  'amount_decrease',
] as const;
export type ChargeUpdateType = (typeof VALID_CHARGE_UPDATE_TYPES)[number];

export const VALID_CHARGE_CALC_TYPES = ['fixed', 'per_sqft'] as const;
export type ChargeCalcType = (typeof VALID_CHARGE_CALC_TYPES)[number];

export interface ChargeRateUpdateInput {
  chargeTypeId: string;
  updateType: ChargeUpdateType;
  calculationType: ChargeCalcType;
  rateValue: number;
  floorNumber?: number | null;
  remarks?: string | null;
  syncSchedules?: boolean;
}

export interface ChargeRatePreviewUnit {
  unitChargeId: string;
  unitId: string;
  unitNumber: string;
  floorNumber: number | null;
  floorLabel: string | null;
  areaSqft: number;
  oldRate: number | null;
  newRate: number | null;
  oldAmount: number;
  newAmount: number;
  activeScheduleCount: number;
  confirmedScheduleCount: number;
}

export interface ChargeRateUpdateHistoryRow {
  id: string;
  companyId: string;
  propertyId: string;
  chargeTypeId: string | null;
  chargeTypeCode: string;
  chargeTypeName: string;
  floorNumber: number | null;
  floorLabel: string | null;
  updateType: ChargeUpdateType;
  calculationType: ChargeCalcType;
  rateValue: number;
  unitsUpdated: number;
  schedulesSynced: number;
  syncSchedules: boolean;
  remarks: string | null;
  changedBy: string | null;
  changedAt: string;
  changedByUser: {
    id: string;
    email: string;
    profile: { firstName: string; lastName: string } | null;
  } | null;
}

let historyTablePromise: Promise<void> | null = null;

async function ensureChargeRateUpdateHistoryTable(): Promise<void> {
  if (!historyTablePromise) {
    historyTablePromise = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "charge_rate_update_history" (
          "id" UUID NOT NULL DEFAULT gen_random_uuid(),
          "company_id" UUID NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
          "property_id" UUID NOT NULL REFERENCES "properties"("id") ON DELETE CASCADE,
          "charge_type_id" UUID REFERENCES "charge_types"("id") ON DELETE SET NULL,
          "charge_type_code" VARCHAR(50) NOT NULL,
          "charge_type_name" VARCHAR(150) NOT NULL,
          "floor_number" SMALLINT,
          "floor_label" VARCHAR(50),
          "update_type" VARCHAR(30) NOT NULL,
          "calculation_type" VARCHAR(20) NOT NULL,
          "rate_value" DECIMAL(15, 2) NOT NULL,
          "units_updated" INT NOT NULL DEFAULT 0,
          "schedules_synced" INT NOT NULL DEFAULT 0,
          "sync_schedules" BOOLEAN NOT NULL DEFAULT FALSE,
          "remarks" VARCHAR(255),
          "changed_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
          "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "charge_rate_update_history_pkey" PRIMARY KEY ("id")
        )
      `);
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "charge_rate_update_history_company_id_idx" ON "charge_rate_update_history"("company_id")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "charge_rate_update_history_property_id_idx" ON "charge_rate_update_history"("property_id")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "charge_rate_update_history_changed_at_idx" ON "charge_rate_update_history"("property_id", "changed_at" DESC)`,
      );
    })().catch((err) => {
      logger.warn('[ChargeRateUpdate] Could not ensure charge_rate_update_history table:', err);
      historyTablePromise = null;
    });
  }
  return historyTablePromise;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function computeNextValues(
  oldRate: number | null,
  oldAmount: number,
  areaSqft: number,
  updateType: ChargeUpdateType,
  calculationType: ChargeCalcType,
  rateValue: number,
): { newRate: number | null; newAmount: number } {
  if (calculationType === 'per_sqft') {
    const baseRate = oldRate != null ? oldRate : (areaSqft > 0 ? round2(oldAmount / areaSqft) : 0);
    let nextRate = baseRate;
    switch (updateType) {
      case 'amount_fixed':
        nextRate = round2(rateValue);
        break;
      case 'pct_increase':
        nextRate = round2(baseRate * (1 + rateValue / 100));
        break;
      case 'pct_decrease':
        nextRate = Math.max(0, round2(baseRate * (1 - rateValue / 100)));
        break;
      case 'amount_increase':
        nextRate = round2(baseRate + rateValue);
        break;
      case 'amount_decrease':
        nextRate = Math.max(0, round2(baseRate - rateValue));
        break;
    }
    const nextAmount = round2(nextRate * areaSqft);
    return { newRate: nextRate, newAmount: nextAmount };
  }

  let nextAmount = oldAmount;
  switch (updateType) {
    case 'amount_fixed':
      nextAmount = round2(rateValue);
      break;
    case 'pct_increase':
      nextAmount = round2(oldAmount * (1 + rateValue / 100));
      break;
    case 'pct_decrease':
      nextAmount = Math.max(0, round2(oldAmount * (1 - rateValue / 100)));
      break;
    case 'amount_increase':
      nextAmount = round2(oldAmount + rateValue);
      break;
    case 'amount_decrease':
      nextAmount = Math.max(0, round2(oldAmount - rateValue));
      break;
  }
  return { newRate: null, newAmount: nextAmount };
}

export class ChargeRateUpdateService {
  private validateInput(dto: Record<string, unknown>): ChargeRateUpdateInput {
    const chargeTypeId = String(dto.chargeTypeId ?? '').trim();
    if (!chargeTypeId) throw AppError.badRequest('Charge Type is required');

    const updateType = String(dto.updateType ?? '').trim() as ChargeUpdateType;
    if (!VALID_CHARGE_UPDATE_TYPES.includes(updateType)) {
      throw AppError.badRequest(`Update Type must be one of: ${VALID_CHARGE_UPDATE_TYPES.join(', ')}`);
    }

    const calculationType = String(dto.calculationType ?? '').trim() as ChargeCalcType;
    if (!VALID_CHARGE_CALC_TYPES.includes(calculationType)) {
      throw AppError.badRequest('Calculation must be Fixed or Per SqFt');
    }

    const rateValue = Number(dto.rateValue);
    if (!Number.isFinite(rateValue) || rateValue < 0) {
      throw AppError.badRequest('Rate must be a valid non-negative number');
    }
    if (updateType !== 'amount_fixed' && rateValue <= 0) {
      throw AppError.badRequest('Rate must be greater than 0');
    }
    if (updateType === 'pct_decrease' && rateValue > 100) {
      throw AppError.badRequest('% Decrease cannot exceed 100%');
    }

    const rawFloor = dto.floorNumber;
    let floorNumber: number | null = null;
    if (rawFloor !== undefined && rawFloor !== null && String(rawFloor).trim() !== '') {
      const parsed = Number(rawFloor);
      if (!Number.isInteger(parsed)) {
        throw AppError.badRequest('Floor must be a valid floor number');
      }
      floorNumber = parsed;
    }

    const remarksRaw = typeof dto.remarks === 'string' ? dto.remarks.trim() : '';
    const remarks = remarksRaw ? remarksRaw.slice(0, 255) : null;

    return {
      chargeTypeId,
      updateType,
      calculationType,
      rateValue: round2(rateValue),
      floorNumber,
      remarks,
      syncSchedules: Boolean(dto.syncSchedules),
    };
  }

  private async resolveContext(companyId: string, propertyId: string, input: ChargeRateUpdateInput) {
    const [property, chargeType, floorSetups] = await Promise.all([
      prisma.property.findFirst({
        where: { id: propertyId, companyId, deletedAt: null },
        select: { id: true, name: true, currency: true },
      }),
      prisma.chargeType.findFirst({
        where: {
          id: input.chargeTypeId,
          isActive: true,
          OR: [{ companyId }, { companyId: null }],
        },
        select: { id: true, code: true, name: true, category: true },
      }),
      prisma.floorSetup.findMany({
        where: { propertyId },
        select: { floorNumber: true, floorLabel: true },
      }),
    ]);

    if (!property) throw AppError.notFound('Property');
    if (!chargeType) throw AppError.notFound('Charge Type');

    const codeUpper = (chargeType.code || '').trim().toUpperCase();
    const catLower = (chargeType.category || '').trim().toLowerCase();
    if (codeUpper === 'RENT' || catLower === 'rent') {
      throw AppError.badRequest('Base Rent cannot be updated here — use Rental Rate Setup instead');
    }

    const floorLabelMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel]));
    const selectedFloorLabel = input.floorNumber != null
      ? (floorLabelMap.get(input.floorNumber) ?? `Floor ${input.floorNumber}`)
      : null;

    // Fetch ONLY existing unit_charges on this property matching Charge Type + Calculation Type (+ optional Floor)
    const unitCharges = await prisma.unitCharge.findMany({
      where: {
        chargeTypeId: input.chargeTypeId,
        calculationType: input.calculationType,
        unit: {
          propertyId,
          companyId,
          deletedAt: null,
          ...(input.floorNumber != null ? { floorNumber: input.floorNumber } : {}),
        },
      },
      include: {
        unit: {
          select: {
            id: true,
            unitNumber: true,
            floorNumber: true,
            floorLabel: true,
            areaSqft: true,
          },
        },
      },
    });

    // Also count how many unit charges of this Charge Type exist with the OTHER calculationType (for helpful UI hint)
    const otherCalcCount = await prisma.unitCharge.count({
      where: {
        chargeTypeId: input.chargeTypeId,
        calculationType: { not: input.calculationType },
        unit: {
          propertyId,
          companyId,
          deletedAt: null,
          ...(input.floorNumber != null ? { floorNumber: input.floorNumber } : {}),
        },
      },
    });

    const previewUnits: ChargeRatePreviewUnit[] = [];
    let skippedZeroAreaCount = 0;

    for (const uc of unitCharges) {
      const areaSqft = Number(uc.unit.areaSqft || 0);
      if (input.calculationType === 'per_sqft' && areaSqft <= 0) {
        skippedZeroAreaCount++;
        continue;
      }
      const oldAmount = Number(uc.amount);
      const oldRate = uc.rate != null ? Number(uc.rate) : null;
      const { newRate, newAmount } = computeNextValues(
        oldRate,
        oldAmount,
        areaSqft,
        input.updateType,
        input.calculationType,
        input.rateValue,
      );
      const resolvedFloorLabel =
        (uc.unit.floorNumber != null ? floorLabelMap.get(uc.unit.floorNumber) : undefined) ||
        uc.unit.floorLabel ||
        (uc.unit.floorNumber != null ? `Floor ${uc.unit.floorNumber}` : null);

      previewUnits.push({
        unitChargeId: uc.id,
        unitId: uc.unitId,
        unitNumber: uc.unit.unitNumber,
        floorNumber: uc.unit.floorNumber,
        floorLabel: resolvedFloorLabel,
        areaSqft,
        oldRate: input.calculationType === 'per_sqft' ? (oldRate ?? round2(oldAmount / areaSqft)) : null,
        newRate,
        oldAmount,
        newAmount,
        activeScheduleCount: 0,
        confirmedScheduleCount: 0,
      });
    }

    // Sort naturally by floorNumber, then unitNumber
    previewUnits.sort((a, b) => {
      const fa = a.floorNumber ?? 9999;
      const fb = b.floorNumber ?? 9999;
      if (fa !== fb) return fa - fb;
      return a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true });
    });

    // Check active / confirmed billing schedules on these exact units + chargeType
    const affectedUnitIds = previewUnits.map((u) => u.unitId);
    const activeSchedules = affectedUnitIds.length > 0
      ? await prisma.billingSchedule.findMany({
          where: {
            companyId,
            propertyId,
            unitId: { in: affectedUnitIds },
            chargeTypeId: input.chargeTypeId,
            status: { in: ['active', 'confirmed'] },
          },
          select: {
            id: true,
            unitId: true,
            status: true,
            amount: true,
          },
        })
      : [];

    const activeCountByUnit = new Map<string, number>();
    const confirmedCountByUnit = new Map<string, number>();
    for (const s of activeSchedules) {
      if (!s.unitId) continue;
      if (s.status === 'confirmed') {
        confirmedCountByUnit.set(s.unitId, (confirmedCountByUnit.get(s.unitId) || 0) + 1);
      } else {
        activeCountByUnit.set(s.unitId, (activeCountByUnit.get(s.unitId) || 0) + 1);
      }
    }
    for (const u of previewUnits) {
      u.activeScheduleCount = activeCountByUnit.get(u.unitId) || 0;
      u.confirmedScheduleCount = confirmedCountByUnit.get(u.unitId) || 0;
    }

    return {
      property,
      chargeType,
      selectedFloorLabel,
      previewUnits,
      skippedZeroAreaCount,
      otherCalcCount,
      affectedScheduleCount: activeSchedules.length,
      confirmedScheduleCount: activeSchedules.filter((s) => s.status === 'confirmed').length,
    };
  }

  async preview(companyId: string, propertyId: string, dto: Record<string, unknown>) {
    const input = this.validateInput(dto);
    const ctx = await this.resolveContext(companyId, propertyId, input);
    return {
      chargeType: ctx.chargeType,
      floorNumber: input.floorNumber,
      floorLabel: ctx.selectedFloorLabel,
      updateType: input.updateType,
      calculationType: input.calculationType,
      rateValue: input.rateValue,
      matchedUnitCount: ctx.previewUnits.length,
      skippedZeroAreaCount: ctx.skippedZeroAreaCount,
      otherCalcCount: ctx.otherCalcCount,
      affectedScheduleCount: ctx.affectedScheduleCount,
      confirmedScheduleCount: ctx.confirmedScheduleCount,
      units: ctx.previewUnits,
    };
  }

  async apply(companyId: string, propertyId: string, dto: Record<string, unknown>, userId: string) {
    await ensureChargeRateUpdateHistoryTable();
    const input = this.validateInput(dto);
    const ctx = await this.resolveContext(companyId, propertyId, input);

    if (ctx.previewUnits.length === 0) {
      throw AppError.badRequest(
        ctx.skippedZeroAreaCount > 0
          ? `All ${ctx.skippedZeroAreaCount} matching unit(s) have 0 SqFt area and cannot be calculated Per SqFt`
          : 'No units with this Charge Type and Calculation Method were found to update',
      );
    }

    const historyId = randomUUID();
    let schedulesSynced = 0;

    await prisma.$transaction(async (tx) => {
      const affectedUnitIds = ctx.previewUnits.map((u) => u.unitId);

      // Load any draft leases and active/confirmed schedule unit IDs on affected units
      const [draftLeases, activeSchedUnits] = await Promise.all([
        tx.lease.findMany({
          where: {
            companyId,
            propertyId,
            unitId: { in: affectedUnitIds },
            status: 'draft',
            deletedAt: null,
          },
          select: { id: true, unitId: true },
        }),
        input.syncSchedules
          ? tx.billingSchedule.findMany({
              where: {
                companyId,
                propertyId,
                unitId: { in: affectedUnitIds },
                chargeTypeId: input.chargeTypeId,
                status: { in: ['active', 'confirmed'] },
              },
              select: { unitId: true },
              distinct: ['unitId'],
            })
          : Promise.resolve([]),
      ]);

      const draftLeaseIdsByUnit = new Map<string, string[]>();
      for (const dl of draftLeases) {
        const arr = draftLeaseIdsByUnit.get(dl.unitId) || [];
        arr.push(dl.id);
        draftLeaseIdsByUnit.set(dl.unitId, arr);
      }
      const unitsWithActiveSchedules = new Set(
        activeSchedUnits.map((s) => s.unitId).filter((id): id is string => Boolean(id)),
      );

      for (const item of ctx.previewUnits) {
        await tx.unitCharge.update({
          where: { id: item.unitChargeId },
          data: {
            rate: item.newRate,
            amount: item.newAmount,
          },
        });

        // Always keep draft leases on this unit synced with the updated charge amount
        const draftIds = draftLeaseIdsByUnit.get(item.unitId);
        if (draftIds && draftIds.length > 0) {
          await tx.billingSchedule.updateMany({
            where: {
              leaseId: { in: draftIds },
              unitId: item.unitId,
              chargeTypeId: input.chargeTypeId,
              status: 'draft',
            },
            data: { amount: item.newAmount },
          });
        }

        // Sync active & confirmed billing schedules on this unit when user confirmed syncSchedules
        if (input.syncSchedules && unitsWithActiveSchedules.has(item.unitId)) {
          const res = await tx.billingSchedule.updateMany({
            where: {
              companyId,
              propertyId,
              unitId: item.unitId,
              chargeTypeId: input.chargeTypeId,
              status: { in: ['active', 'confirmed'] },
            },
            data: {
              amount: item.newAmount,
              status: 'active',
            },
          });
          schedulesSynced += res.count;
        }
      }

      await tx.unitChargeHistory.createMany({
        data: ctx.previewUnits.map((item) => ({
          unitId: item.unitId,
          chargeId: item.unitChargeId,
          action: 'modified',
          chargeTypeId: input.chargeTypeId,
          amount: item.newAmount,
          oldChargeTypeId: input.chargeTypeId,
          oldAmount: item.oldAmount,
          changedBy: userId,
        })),
      });

      await tx.$executeRaw`
        INSERT INTO "charge_rate_update_history" (
          "id",
          "company_id",
          "property_id",
          "charge_type_id",
          "charge_type_code",
          "charge_type_name",
          "floor_number",
          "floor_label",
          "update_type",
          "calculation_type",
          "rate_value",
          "units_updated",
          "schedules_synced",
          "sync_schedules",
          "remarks",
          "changed_by"
        ) VALUES (
          ${historyId}::uuid,
          ${companyId}::uuid,
          ${propertyId}::uuid,
          ${ctx.chargeType.id}::uuid,
          ${ctx.chargeType.code},
          ${ctx.chargeType.name},
          ${input.floorNumber},
          ${ctx.selectedFloorLabel},
          ${input.updateType},
          ${input.calculationType},
          ${input.rateValue},
          ${ctx.previewUnits.length},
          ${schedulesSynced},
          ${Boolean(input.syncSchedules)},
          ${input.remarks},
          ${userId}::uuid
        )
      `;
    }, { maxWait: 15000, timeout: 60000 });

    const history = await this.getHistory(companyId, propertyId);
    const createdRecord = history.find((h) => h.id === historyId) ?? null;

    return {
      historyRecord: createdRecord,
      unitsUpdated: ctx.previewUnits.length,
      schedulesSynced,
      skippedZeroAreaCount: ctx.skippedZeroAreaCount,
    };
  }

  async getHistory(companyId: string, propertyId: string): Promise<ChargeRateUpdateHistoryRow[]> {
    await ensureChargeRateUpdateHistoryTable();
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        company_id: string;
        property_id: string;
        charge_type_id: string | null;
        charge_type_code: string;
        charge_type_name: string;
        floor_number: number | null;
        floor_label: string | null;
        update_type: string;
        calculation_type: string;
        rate_value: any;
        units_updated: number;
        schedules_synced: number;
        sync_schedules: boolean;
        remarks: string | null;
        changed_by: string | null;
        changed_at: Date;
        user_email: string | null;
        first_name: string | null;
        last_name: string | null;
      }>
    >`
      SELECT
        h."id",
        h."company_id",
        h."property_id",
        h."charge_type_id",
        h."charge_type_code",
        h."charge_type_name",
        h."floor_number",
        h."floor_label",
        h."update_type",
        h."calculation_type",
        h."rate_value",
        h."units_updated",
        h."schedules_synced",
        h."sync_schedules",
        h."remarks",
        h."changed_by",
        h."changed_at",
        u."email" AS "user_email",
        up."first_name",
        up."last_name"
      FROM "charge_rate_update_history" h
      LEFT JOIN "users" u ON u."id" = h."changed_by"
      LEFT JOIN "user_profiles" up ON up."user_id" = h."changed_by"
      WHERE h."company_id" = ${companyId}::uuid
        AND h."property_id" = ${propertyId}::uuid
      ORDER BY h."changed_at" DESC
      LIMIT 500
    `;

    return rows.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      propertyId: r.property_id,
      chargeTypeId: r.charge_type_id,
      chargeTypeCode: r.charge_type_code,
      chargeTypeName: r.charge_type_name,
      floorNumber: r.floor_number != null ? Number(r.floor_number) : null,
      floorLabel: r.floor_label,
      updateType: r.update_type as ChargeUpdateType,
      calculationType: r.calculation_type as ChargeCalcType,
      rateValue: Number(r.rate_value),
      unitsUpdated: Number(r.units_updated),
      schedulesSynced: Number(r.schedules_synced),
      syncSchedules: Boolean(r.sync_schedules),
      remarks: r.remarks,
      changedBy: r.changed_by,
      changedAt: new Date(r.changed_at).toISOString(),
      changedByUser: r.changed_by && r.user_email
        ? {
            id: r.changed_by,
            email: r.user_email,
            profile: r.first_name || r.last_name
              ? { firstName: r.first_name || '', lastName: r.last_name || '' }
              : null,
          }
        : null,
    }));
  }
}

export const chargeRateUpdateService = new ChargeRateUpdateService();
