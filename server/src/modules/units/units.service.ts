import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { redis } from '../../common/redis';
import {
  UNIT_TYPES, UNIT_STATUS_TRANSITIONS, SQM_TO_SQFT,
} from './seeds/seedData';
import { resolveTerminationPolicy, computeTerminationPenalty } from '../leases/services/helpers';
import { webhookLeaseTerminated } from '../../common/webhookHooks';
import { clearShopIdentityOp, shouldClearShopIdentity } from '../mall/shopProfileReset';
import { invalidateMallPublicCache } from '../mall/publicCache';
import { saveUnitPhotoBlob, deleteUnitPhotoBlob } from '../../common/unitPhotoStore';
import { rentalRateSetupService, normalizeUnitLevel } from '../properties/rentalRateSetup.service';
import { resolveChargeCategoryMap, isCategoryMonthly } from '../billing/chargeCategory.helper';
import { ensureScheduleTypeColumn, setScheduleTypeByIds } from '../billing/scheduleType.helper';
import { stripServerKeys } from '../../common/http/dtoSanitizer';

// ══════════════════════════════════════════════
// SEED
// ══════════════════════════════════════════════
export async function seedUnitTypes() {
  const existing = await prisma.unitType.findMany({ select: { code: true } });
  const existingCodes = new Set(existing.map((u) => u.code));
  const missing = UNIT_TYPES.filter((t) => !existingCodes.has(t.code));
  if (missing.length > 0) {
    await prisma.unitType.createMany({ data: missing, skipDuplicates: true });
    logger.info(`Seeded ${missing.length} unit types`);
  }
}

// ══════════════════════════════════════════════
// HELPER
// ══════════════════════════════════════════════
function autoConvertArea(data: Record<string, unknown>) {
  const sqft = data.areaSqft as number | undefined;
  const sqm  = data.areaSqm  as number | undefined;
  if (sqft && !sqm) data.areaSqm  = Math.round((sqft / SQM_TO_SQFT) * 100) / 100;
  if (sqm  && !sqft) data.areaSqft = Math.round(sqm * SQM_TO_SQFT * 100) / 100;
}


// ══════════════════════════════════════════════
// TOWERS SERVICE
// ══════════════════════════════════════════════
export class TowersService {
  async findAll(propertyId: string) {
    const towers = await prisma.tower.findMany({
      where: { propertyId, isActive: true },
      include: {
        sections: { orderBy: { sortOrder: 'asc' } },
      },
      orderBy: { sortOrder: 'asc' },
    });

    // Single grouped query for per-tower status counts (eliminates N+1 per tower)
    const towerIds = towers.map((t) => t.id);
    const allCounts = towerIds.length > 0
      ? await prisma.unit.groupBy({
          by: ['towerId', 'status'],
          where: { towerId: { in: towerIds }, deletedAt: null },
          _count: true,
        })
      : [];

    const statsByTower = new Map<string, Record<string, number>>();
    for (const row of allCounts) {
      if (!row.towerId) continue;
      let stats = statsByTower.get(row.towerId);
      if (!stats) {
        stats = { total: 0, available: 0, occupied: 0, reserved: 0, maintenance: 0, not_for_rent: 0 };
        statsByTower.set(row.towerId, stats);
      }
      stats.total += row._count;
      stats[row.status] = row._count;
    }

    return towers.map((t) => ({
      ...t,
      unitStats: statsByTower.get(t.id) || {
        total: 0,
        available: 0,
        occupied: 0,
        reserved: 0,
        maintenance: 0,
        not_for_rent: 0,
      },
    }));
  }

  async create(propertyId: string, companyId: string, dto: Record<string, unknown>) {
    const { sections, ...towerData } = dto;
    const safeTowerData = stripServerKeys(towerData, ['propertyId']);
    return prisma.tower.create({
      data: {
        ...(safeTowerData as any),
        propertyId,
        companyId,
        sections: sections
          ? { create: (sections as any[]).map((s: any, i: number) => ({ ...stripServerKeys(s, ['towerId']), sortOrder: i })) }
          : undefined,
      },
      include: { sections: true },
    });
  }

  async update(towerId: string, propertyId: string, dto: Record<string, unknown>) {
    const tower = await prisma.tower.findFirst({ where: { id: towerId, propertyId } });
    if (!tower) throw AppError.notFound('Tower');
    const safeData = stripServerKeys(dto, ['propertyId']);
    return prisma.tower.update({ where: { id: tower.id }, data: safeData as any, include: { sections: true } });
  }

  async delete(towerId: string, propertyId: string) {
    const tower = await prisma.tower.findFirst({ where: { id: towerId, propertyId } });
    if (!tower) throw AppError.notFound('Tower');
    const unitCount = await prisma.unit.count({ where: { towerId, deletedAt: null } });
    if (unitCount > 0) throw new AppError(409, 'TOWER_HAS_UNITS', `Cannot delete tower with ${unitCount} active units`);
    return prisma.tower.delete({ where: { id: tower.id } });
  }

  // Sections
  async addSection(towerId: string, propertyId: string, dto: Record<string, unknown>) {
    const tower = await prisma.tower.findFirst({ where: { id: towerId, propertyId }, select: { id: true } });
    if (!tower) throw AppError.notFound('Tower');
    const safeData = stripServerKeys(dto, ['towerId']);
    return prisma.towerSection.create({ data: { ...(safeData as any), towerId: tower.id } });
  }

  async updateSection(towerId: string, propertyId: string, sectionId: string, dto: Record<string, unknown>) {
    const tower = await prisma.tower.findFirst({ where: { id: towerId, propertyId }, select: { id: true } });
    if (!tower) throw AppError.notFound('Tower');
    const section = await prisma.towerSection.findFirst({ where: { id: sectionId, towerId: tower.id } });
    if (!section) throw AppError.notFound('Section');
    const safeData = stripServerKeys(dto, ['towerId']);
    return prisma.towerSection.update({ where: { id: section.id }, data: safeData as any });
  }

  async deleteSection(towerId: string, propertyId: string, sectionId: string) {
    const tower = await prisma.tower.findFirst({ where: { id: towerId, propertyId }, select: { id: true } });
    if (!tower) throw AppError.notFound('Tower');
    const section = await prisma.towerSection.findFirst({ where: { id: sectionId, towerId: tower.id } });
    if (!section) throw AppError.notFound('Section');
    // Unlink units from this section
    await prisma.unit.updateMany({ where: { sectionId: section.id }, data: { sectionId: null } });
    return prisma.towerSection.delete({ where: { id: section.id } });
  }
}

// ══════════════════════════════════════════════
// UNITS SERVICE
// ══════════════════════════════════════════════
export class UnitsService {

  /** Throws if floorNumber is set and outside the caller's role-scoped floor access. */
  private assertFloorAllowed(floorScope: number[] | null | undefined, floorNumber: unknown) {
    if (!floorScope || floorNumber === undefined || floorNumber === null) return;
    if (!floorScope.includes(floorNumber as number)) {
      throw new AppError(403, 'FLOOR_ACCESS_DENIED', `You do not have access to floor ${floorNumber}`);
    }
  }

  /** Shared filter-to-where builder for the units list and the "select all" id lookup. */
  private buildListWhere(propertyId: string, query: {
    towerId?: string; sectionId?: string; status?: string; unitType?: string;
    floor?: number; search?: string; floorScope?: number[];
  }) {
    const { towerId, sectionId, status, unitType, floor, search, floorScope } = query;
    const where: Record<string, unknown> = { propertyId, deletedAt: null };

    if (towerId)   where.towerId   = towerId;
    if (sectionId) where.sectionId = sectionId;
    if (status) {
      const statuses = (status as string).split(',').map(s => s.trim()).filter(Boolean);
      where.status = statuses.length === 1 ? statuses[0] : { in: statuses };
    }
    if (unitType)  where.unitType  = unitType;
    if (floor !== undefined) {
      this.assertFloorAllowed(floorScope, floor);
      where.floorNumber = floor;
    } else if (floorScope) {
      where.floorNumber = { in: floorScope };
    }
    if (search)    where.OR = [
      { unitNumber:  { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
      { ownerName:   { contains: search, mode: 'insensitive' } },
    ];

    return where;
  }

  // ── List ───────────────────────────────────
  async findAll(propertyId: string, query: {
    towerId?: string; sectionId?: string; status?: string; unitType?: string;
    floor?: number; search?: string; page?: number; limit?: number; floorScope?: number[];
  }) {
    const { page = 1, limit = 50 } = query;
    const where = this.buildListWhere(propertyId, query);

    const [data, total] = await Promise.all([
      prisma.unit.findMany({
        where,
        include: {
          tower:       { select: { id: true, name: true, code: true } },
          section:     { select: { id: true, name: true } },
          unitTypeRef: { select: { id: true, code: true, name: true, category: true } },
          meters:      { where: { isActive: true }, select: { meterType: true, meterSerialNo: true } },
          amenities:   { select: { amenity: true } },
          shopProfile: { select: { brandName: true, tradeCategory: true, shopNumber: true } },
        },
        orderBy: [{ floorNumber: 'asc' }, { unitNumber: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.unit.count({ where }),
    ]);

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** All unit ids matching the current list filters, unpaginated — backs "select all" in the UI. */
  async findAllIds(propertyId: string, query: {
    towerId?: string; sectionId?: string; status?: string; unitType?: string;
    floor?: number; search?: string; floorScope?: number[];
  }) {
    const where = this.buildListWhere(propertyId, query);
    const rows = await prisma.unit.findMany({ where, select: { id: true } });
    return rows.map((r) => r.id);
  }

  // ── Parking (Module 2.6) ───────────────────
  /**
   * Parking-category unit types (Car Park / Bike Park / EV Bay from the Unit Type catalog) that
   * are actually in use on this property's units, for the "Parking" dropdown. Empty if none.
   * A unit becomes a "Park Unit" simply by having its Unit Type set to one of these — no separate tagging step.
   */
  async getParkingTypes(propertyId: string) {
    const parkingUnitTypes = await prisma.unitType.findMany({
      where: { category: 'parking', isActive: true },
      select: { code: true, name: true },
    });
    if (parkingUnitTypes.length === 0) return [];

    const rows = await prisma.unit.findMany({
      where: { propertyId, deletedAt: null, unitType: { in: parkingUnitTypes.map((t) => t.code) } },
      distinct: ['unitType'],
      select: { unitType: true },
    });
    const present = new Set(rows.map((r) => r.unitType));
    return parkingUnitTypes.filter((t) => present.has(t.code));
  }

  async findById(propertyId: string, unitId: string, floorScope?: number[] | null) {
    const unit = await prisma.unit.findFirst({
      where: { id: unitId, propertyId, deletedAt: null },
      include: {
        tower:        { select: { id: true, name: true, code: true } },
        section:      { select: { id: true, name: true } },
        unitTypeRef:  true,
        meters:       { where: { isActive: true } },
        amenities:    true,
        shopProfile:  { select: { brandName: true, tradeCategory: true, shopNumber: true } },
        statusHistory: {
          include: {
            changedByUser: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
          },
          orderBy: { changedAt: 'desc' },
          take: 20,
        },
        meterReadingHistory: {
          include: {
            recordedByUser: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
          },
          orderBy: { recordedAt: 'desc' },
          take: 20,
        },
        unitChargeHistory: {
          include: {
            changedByUser: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
            chargeType:    { select: { id: true, name: true } },
          },
          orderBy: { changedAt: 'desc' },
          take: 30,
        },
        leases: {
          select: {
            id: true,
            leaseNumber: true,
            status: true,
            startDate: true,
            endDate: true,
            rentAmount: true,
            currency: true,
            billingCycle: true,
            leaseTermMonths: true,
            tenant: {
              select: {
                id: true,
                tenantType: true,
                firstName: true,
                lastName: true,
                companyName: true,
                email: true,
              },
            },
          },
          orderBy: { startDate: 'desc' },
          take: 20,
        },
      },
    });
    if (!unit) throw AppError.notFound('Unit');
    this.assertFloorAllowed(floorScope, unit.floorNumber);

    // If unit doesn't have a shopProfile brandName yet, check its latest non-cancelled lease / converted lead
    if (!unit.shopProfile?.brandName && unit.leases && unit.leases.length > 0) {
      const targetLease = unit.leases.find((l) => l.status !== 'cancelled') || unit.leases[0];
      if (targetLease) {
        let fallbackShopName = '';
        try {
          const leaseRow = await prisma.lease.findUnique({
            where: { id: targetLease.id },
            select: { shopName: true },
          });
          fallbackShopName = (leaseRow?.shopName || '').trim();
        } catch (_e) {}

        if (!fallbackShopName) {
          const convertedLead = await prisma.lead.findFirst({
            where: {
              companyId: unit.companyId,
              deletedAt: null,
              OR: [
                { convertedLeaseId: targetLease.id },
                ...(targetLease.tenant?.id ? [{ convertedTenantId: targetLease.tenant.id }] : []),
              ],
            },
            select: { companyName: true, shopName: true },
            orderBy: { updatedAt: 'desc' },
          });
          fallbackShopName = (convertedLead?.shopName || convertedLead?.companyName || '').trim();
        }

        if (fallbackShopName) {
          const synced = await prisma.shopProfile.upsert({
            where: { unitId: unit.id },
            create: {
              unitId: unit.id,
              companyId: unit.companyId,
              propertyId: unit.propertyId,
              brandName: fallbackShopName,
              shopNumber: unit.unitNumber,
              tradeCategory: unit.zone || 'Other',
            },
            update: {
              brandName: fallbackShopName,
              ...(unit.zone ? { tradeCategory: unit.zone } : {}),
            },
            select: { brandName: true, tradeCategory: true, shopNumber: true },
          });
          (unit as any).shopProfile = synced;
        }
      }
    }

    return unit;
  }
  // ── Check conflicts (case-insensitive) ─────
  async checkConflicts(propertyId: string, unitNumbers: string[]): Promise<string[]> {
    const lowerSet = new Set(unitNumbers.map((n) => n.toLowerCase()));
    const existing = await prisma.unit.findMany({
      where: { propertyId, deletedAt: null },
      select: { unitNumber: true },
    });
    return existing
      .filter((e) => lowerSet.has(e.unitNumber.toLowerCase()))
      .map((e) => e.unitNumber);
  }

  // ── Create ─────────────────────────────────
  async create(propertyId: string, companyId: string, dto: Record<string, unknown>, userId: string, floorScope?: number[] | null) {
    const { amenities, shopName, ...unitData } = dto;

    this.assertFloorAllowed(floorScope, unitData.floorNumber);
    autoConvertArea(unitData);

    if (!unitData.currency) throw new AppError(400, 'CURRENCY_REQUIRED', 'Currency is required');
    if (!unitData.areaSqft || Number(unitData.areaSqft) <= 0) throw new AppError(400, 'AREA_REQUIRED', 'Area is required');

    // Normalize unitLevel ('-' or '' -> null)
    const normalizedUnitLevel = normalizeUnitLevel(unitData.unitLevel);
    unitData.unitLevel = normalizedUnitLevel;

    // Auto-apply matching Rental Rate Setup when rate is not explicitly provided
    const rateUnset = unitData.rate === undefined || unitData.rate === null || unitData.rate === '';
    if (rateUnset && unitData.floorNumber != null && unitData.unitType) {
      const matchedRate = await rentalRateSetupService.findMatchingRate(
        propertyId,
        Number(unitData.floorNumber),
        String(unitData.unitType),
        normalizedUnitLevel,
      );
      if (matchedRate) {
        unitData.calculationOn = matchedRate.cMethod;
        unitData.rate = Number(matchedRate.rate);
      }
    }

    // Check unique (case-insensitive)
    const existing = await prisma.unit.findFirst({ where: { unitNumber: { equals: unitData.unitNumber as string, mode: 'insensitive' }, propertyId, deletedAt: null } });
    if (existing) throw new AppError(409, 'UNIT_NUMBER_TAKEN', `Unit number "${unitData.unitNumber}" already exists`);

    const unit = await prisma.unit.create({
      data: {
        propertyId, companyId,
        ...unitData as any,
        amenities: amenities
          ? { create: (amenities as string[]).map((a) => ({ amenity: a })) }
          : undefined,
      },
    });

    const trimmedShopName = typeof shopName === 'string' ? shopName.trim() : '';
    if (trimmedShopName) {
      await prisma.shopProfile.upsert({
        where: { unitId: unit.id },
        create: {
          unitId: unit.id,
          companyId,
          propertyId,
          brandName: trimmedShopName,
          shopNumber: unit.unitNumber,
          tradeCategory: unit.zone || 'Other',
        },
        update: {
          brandName: trimmedShopName,
          ...(unit.zone ? { tradeCategory: unit.zone } : {}),
        },
      });
    }

    // Record initial status
    await prisma.unitStatusHistory.create({
      data: { unitId: unit.id, toStatus: 'available', changedBy: userId },
    });

    // Sync property totalUnits with actual non-deleted unit count
    await this.syncPropertyTotalUnits(propertyId);

    // Invalidate cached stats
    await this.invalidateStatsCache(propertyId);

    return unit;
  }

  /** Recompute and store the exact non-deleted unit count on the parent Property row. */
  async syncPropertyTotalUnits(
    propertyId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    const totalUnits = await client.unit.count({ where: { propertyId, deletedAt: null } });
    await client.property.update({ where: { id: propertyId }, data: { totalUnits } });
  }

  // ── Bulk create ────────────────────────────
  async bulkCreate(propertyId: string, companyId: string, dto: {
    towerId?: string;
    floorRange?: { from: number; to: number; unitsPerFloor: number; unitTypeId: string; unitLevel?: string | null; areaSqft?: number; areaSqm?: number; prefix?: string; useFloorLabelPrefix?: boolean; currency?: string };
    floors?: Array<{ floorNumber: number; units: Array<Record<string, unknown>> }>;
  }, userId: string, floorScope?: number[] | null) {
    const units: Array<Record<string, unknown>> = [];

    if (dto.floorRange) {
      const { from, to, unitsPerFloor, unitTypeId, unitLevel, areaSqft, areaSqm, prefix, useFloorLabelPrefix = true, currency } = dto.floorRange;
      const normalizedUnitLevel = normalizeUnitLevel(unitLevel);
      if (floorScope) {
        for (let floor = from; floor <= to; floor++) this.assertFloorAllowed(floorScope, floor);
      }
      const unitType = await prisma.unitType.findUniqueOrThrow({ where: { id: unitTypeId } });
      const areaSqmCalc = areaSqm ?? (areaSqft ? Math.round((areaSqft / SQM_TO_SQFT) * 100) / 100 : undefined);
      const areaSqftCalc = areaSqft ?? (areaSqm ? Math.round(areaSqm * SQM_TO_SQFT * 100) / 100 : undefined);

      const [floorSetups, matchingRates] = await Promise.all([
        prisma.floorSetup.findMany({
          where: { propertyId, isActive: true, floorNumber: { gte: from, lte: to } },
          select: { floorNumber: true, floorLabel: true, prefix: true },
        }),
        prisma.rentalRateSetup.findMany({
          where: {
            propertyId,
            isActive: true,
            floorNumber: { gte: from, lte: to },
            unitType: unitType.code,
            unitLevel: normalizedUnitLevel,
          },
        }),
      ]);
      const rateByFloorMap = new Map(matchingRates.map((r) => [r.floorNumber, r]));
      const floorLabelMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel]));
      const floorPrefixMap = new Map<number, string>();
      for (const f of floorSetups) {
        if (f.prefix) floorPrefixMap.set(f.floorNumber, f.prefix);
      }

      for (let floor = from; floor <= to; floor++) {
        const floorLabel = floorLabelMap.get(floor) ?? String(floor);
        const floorPrefix = floorPrefixMap.get(floor) ?? String(floor);
        const numberPrefix = useFloorLabelPrefix ? floorPrefix : String(floor);
        const matchedRate = rateByFloorMap.get(floor);
        for (let u = 1; u <= unitsPerFloor; u++) {
          const unitNum = u.toString().padStart(2, '0');
          const unitNumber = `${numberPrefix}${prefix ?? ''}${unitNum}`;
          units.push({
            propertyId, companyId,
            towerId: dto.towerId ?? null,
            unitNumber,
            unitType: unitType.code,
            unitTypeId,
            floorNumber: floor,
            floorLabel,
            unitLevel: normalizedUnitLevel,
            ...(matchedRate ? { calculationOn: matchedRate.cMethod, rate: Number(matchedRate.rate) } : {}),
            areaSqft: areaSqftCalc,
            areaSqm: areaSqmCalc,
            currency: currency ? currency.trim().toUpperCase().slice(0, 3) : null,
            status: 'available',
          });
        }
      }
    }

    // Check for conflicts (case-insensitive) and skip existing units
    const unitNumbers = units.map((u) => u.unitNumber as string);
    const lowerNumbers = unitNumbers.map((n) => n.toLowerCase());
    const existing = await prisma.unit.findMany({
      where: { propertyId, deletedAt: null },
      select: { unitNumber: true },
    }).then((rows) => rows.filter((r) => lowerNumbers.includes(r.unitNumber.toLowerCase())));
    const existingLowerSet = new Set(existing.map((e) => e.unitNumber.toLowerCase()));
    const unitsToCreate = units.filter((u) => !existingLowerSet.has((u.unitNumber as string).toLowerCase()));

    if (unitsToCreate.length === 0 && existing.length > 0) {
      throw new AppError(409, 'UNIT_NUMBER_CONFLICT', `${existing.length} unit number(s) already exist`, {
        conflicts: existing.map((e) => e.unitNumber),
      });
    }

    // Create in transaction
    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const createdUnits = await Promise.all(
          unitsToCreate.map((u) => tx.unit.create({ data: u as any }))
        );
        // Bulk status history
        await tx.unitStatusHistory.createMany({
          data: createdUnits.map((u) => ({ unitId: u.id, toStatus: 'available', changedBy: userId })),
        });
        // Sync property totalUnits with actual non-deleted unit count
        await this.syncPropertyTotalUnits(propertyId, tx);
        return createdUnits;
      });
    } catch (e) {
      // Another request created one of these unit numbers between our pre-check and this
      // transaction — re-check to report exactly which ones instead of a raw DB error.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const nowExisting = await prisma.unit.findMany({
          where: { propertyId, deletedAt: null },
          select: { unitNumber: true },
        }).then((rows) => rows.filter((r) => lowerNumbers.includes(r.unitNumber.toLowerCase())));
        if (nowExisting.length > 0) {
          throw new AppError(409, 'UNIT_NUMBER_CONFLICT', `${nowExisting.length} unit number(s) already exist`, {
            conflicts: nowExisting.map((r) => r.unitNumber),
          });
        }
        throw new AppError(409, 'UNIT_NUMBER_CONFLICT', 'A conflicting unit number was created concurrently — please retry');
      }
      throw e;
    }

    // Invalidate cached stats after transaction
    await this.invalidateStatsCache(propertyId);

    return {
      created: created.length,
      units: created.map((u) => ({ id: u.id, unitNumber: u.unitNumber })),
    };
  }

  // ── Parking-owned unit guard (Module 2.6) ──
  /** Once a Park Unit actually has zones/slots created for it in Parking Management, it's
   * locked here — block edits/deletes so that data doesn't get orphaned. A unit merely tagged
   * Car Park / Bike Park / EV Bay with nothing built on it yet is unaffected. */
  private async isUsedInParkingManagement(unitId: string): Promise<boolean> {
    const [zoneCount, slotCount] = await Promise.all([
      prisma.parkingZone.count({ where: { unitId } }),
      prisma.parkingSlot.count({ where: { unitId } }),
    ]);
    return zoneCount > 0 || slotCount > 0;
  }

  // ── Update ─────────────────────────────────
  async update(propertyId: string, unitId: string, dto: Record<string, unknown>, floorScope?: number[] | null) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, deletedAt: null } });
    if (!unit) throw AppError.notFound('Unit');
    this.assertFloorAllowed(floorScope, unit.floorNumber);

    if (await this.isUsedInParkingManagement(unitId)) {
      throw new AppError(403, 'PARKING_UNIT_LOCKED', 'This unit has zones/slots created under Parking Management and cannot be updated here');
    }

    const { amenities, shopName, ...unitData } = dto;
    this.assertFloorAllowed(floorScope, unitData.floorNumber);
    autoConvertArea(unitData);
    if (unitData.unitLevel !== undefined) {
      unitData.unitLevel = normalizeUnitLevel(unitData.unitLevel);
    }

    // Currency is chosen once (at creation, or on the first save after) and then locked —
    // the client disables the field once set, this is the server-side backstop.
    if (unit.currency) delete unitData.currency;

    if (unitData.unitNumber && unitData.unitNumber !== unit.unitNumber) {
      const conflict = await prisma.unit.findFirst({ where: { unitNumber: { equals: unitData.unitNumber as string, mode: 'insensitive' }, propertyId, id: { not: unitId }, deletedAt: null } });
      if (conflict) throw new AppError(409, 'UNIT_NUMBER_TAKEN', `Unit number "${unitData.unitNumber}" already exists`);
    }

    const updatedUnit = await prisma.unit.update({ where: { id: unitId }, data: unitData as any });

    if (shopName !== undefined) {
      const trimmedShopName = typeof shopName === 'string' ? shopName.trim() : '';
      if (trimmedShopName) {
        await prisma.shopProfile.upsert({
          where: { unitId },
          create: {
            unitId,
            companyId: unit.companyId,
            propertyId,
            brandName: trimmedShopName,
            shopNumber: updatedUnit.unitNumber,
            tradeCategory: updatedUnit.zone || 'Other',
          },
          update: {
            brandName: trimmedShopName,
            ...(unitData.zone !== undefined ? { tradeCategory: updatedUnit.zone || 'Other' } : {}),
          },
        });
      } else {
        await prisma.shopProfile.updateMany({
          where: { unitId },
          data: {
            brandName: null,
            ...(unitData.zone !== undefined ? { tradeCategory: updatedUnit.zone || 'Other' } : {}),
          },
        });
      }
    } else if (unitData.zone !== undefined) {
      await prisma.shopProfile.updateMany({
        where: { unitId },
        data: { tradeCategory: updatedUnit.zone || 'Other' },
      });
    }

    // Recalculate any per_sqft unit charges when areaSqft changes
    if (unitData.areaSqft !== undefined && Number(unitData.areaSqft) !== Number(unit.areaSqft)) {
      const newArea = Number(unitData.areaSqft || 0);
      const perSqftCharges = await prisma.unitCharge.findMany({
        where: { unitId, calculationType: 'per_sqft' },
      });
      const draftLeases = perSqftCharges.length > 0
        ? await prisma.lease.findMany({
            where: { unitId, companyId: unit.companyId, status: 'draft', deletedAt: null },
            select: { id: true },
          })
        : [];
      const draftLeaseIds = draftLeases.map((l) => l.id);

      await Promise.all(
        perSqftCharges.map(async (uc) => {
          const rateVal = uc.rate != null ? Number(uc.rate) : Number(uc.amount);
          const newAmount = Math.round(rateVal * newArea * 100) / 100;
          await prisma.unitCharge.update({
            where: { id: uc.id },
            data: { amount: newAmount },
          });
          if (draftLeaseIds.length > 0) {
            await prisma.billingSchedule.updateMany({
              where: {
                leaseId: { in: draftLeaseIds },
                unitId,
                chargeTypeId: uc.chargeTypeId,
                status: 'draft',
              },
              data: { amount: newAmount },
            });
          }
        })
      );
    }

    invalidateMallPublicCache(propertyId);
    return updatedUnit;
  }

  // ── Status change ──────────────────────────
  async updateStatus(propertyId: string, unitId: string, dto: { status: string; reason?: string }, userId: string) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, deletedAt: null } });
    if (!unit) throw AppError.notFound('Unit');

    const allowed = UNIT_STATUS_TRANSITIONS[unit.status] || [];
    if (!allowed.includes(dto.status)) {
      throw new AppError(400, 'INVALID_STATUS_TRANSITION', `Cannot transition from '${unit.status}' to '${dto.status}'`);
    }

    // Require reason for certain transitions
    const reasonRequired = ['maintenance', 'not_for_rent'].includes(dto.status);
    if (reasonRequired && !dto.reason?.trim()) {
      throw new AppError(400, 'REASON_REQUIRED', `A reason is required when changing status to '${dto.status.replace(/_/g, ' ')}'`);
    }

    // If changing from occupied to available, check if there is an active lease to auto-terminate
    if (unit.status === 'occupied' && dto.status === 'available') {
      const activeLease = await prisma.lease.findFirst({
        where: { unitId, propertyId, status: 'active', deletedAt: null },
        include: { unit: { include: { property: { select: { settings: true } } } } },
      });

      if (activeLease) {
        const termDate = new Date();
        const endDate = new Date(activeLease.endDate);
        const policy = resolveTerminationPolicy((activeLease as any).unit?.property?.settings);
        const calc = computeTerminationPenalty(Number(activeLease.rentAmount), termDate, endDate, policy);
        const isEarly = calc.isEarly;
        const penalty = calc.penalty;
        const penaltyBreakdown = calc.breakdown;

        const terminationReason = dto.reason?.trim()
          ? dto.reason.trim()
          : 'Unit status changed from Occupied to Available';

        await prisma.$transaction([
          prisma.lease.update({
            where: { id: activeLease.id },
            data: {
              status: 'terminated',
              terminationDate: termDate,
              terminationReason,
              terminationType: isEarly ? 'early' : 'normal',
              earlyTerminationPenalty: penalty,
            },
          }),
          prisma.unitStatusHistory.create({
            data: { unitId, fromStatus: unit.status, toStatus: dto.status, reason: dto.reason, changedBy: userId },
          }),
          prisma.unit.update({ where: { id: unitId }, data: { status: dto.status } }),
          ...(shouldClearShopIdentity(unit.status, dto.status) ? [clearShopIdentityOp([unitId])] : []),
          prisma.billingSchedule.updateMany({
            where: { leaseId: activeLease.id, status: { in: ['active', 'confirmed'] }, billingCycle: { not: 'monthly' } },
            data: { status: 'cancelled' },
          }),
        ]);

        await this.invalidateStatsCache(propertyId);
        invalidateMallPublicCache(propertyId);

        const termResult = {
          leaseId: activeLease.id,
          status: 'terminated',
          terminationDate: termDate.toISOString().split('T')[0],
          terminationType: isEarly ? 'early' : 'normal',
          earlyTerminationPenalty: penalty,
          penaltyBreakdown,
        };
        webhookLeaseTerminated(termResult, activeLease.companyId);

        return prisma.unit.findUnique({ where: { id: unitId } });
      }
    }

    await prisma.unitStatusHistory.create({
      data: { unitId, fromStatus: unit.status, toStatus: dto.status, reason: dto.reason, changedBy: userId },
    });

    const result = await prisma.unit.update({ where: { id: unitId }, data: { status: dto.status } });
    if (shouldClearShopIdentity(unit.status, dto.status)) await clearShopIdentityOp([unitId]);

    // Invalidate cached stats
    await this.invalidateStatsCache(propertyId);
    invalidateMallPublicCache(propertyId);

    return result;
  }

  // ── Bulk status change ─────────────────────
  async bulkUpdateStatus(propertyId: string, dto: { unitIds: string[]; status: string; reason?: string }, userId: string) {
    const { unitIds, status, reason } = dto;
    const units = await prisma.unit.findMany({ where: { id: { in: unitIds }, propertyId, deletedAt: null } });

    const reasonRequired = ['maintenance', 'not_for_rent'].includes(status);
    if (reasonRequired && !reason?.trim()) {
      throw new AppError(400, 'REASON_REQUIRED', `A reason is required when changing status to '${status.replace(/_/g, ' ')}'`);
    }

    const updated: string[] = [];
    const failed: Array<{ unitId: string; unitNumber: string; reason: string }> = [];
    const foundIds = new Set(units.map((u) => u.id));

    for (const unitId of unitIds) {
      if (!foundIds.has(unitId)) {
        failed.push({ unitId, unitNumber: unitId, reason: 'Not found' });
      }
    }

    // If changing to 'available', check for units with active leases and skip them
    let activeLeaseUnitIds = new Set<string>();
    if (status === 'available') {
      const activeLeases = await prisma.lease.findMany({
        where: { unitId: { in: unitIds }, propertyId, status: 'active', deletedAt: null },
        select: { unitId: true, leaseNumber: true },
      });
      activeLeaseUnitIds = new Set(activeLeases.map((l) => l.unitId));
    }

    for (const unit of units) {
      const allowed = UNIT_STATUS_TRANSITIONS[unit.status] || [];
      if (!allowed.includes(status)) {
        failed.push({ unitId: unit.id, unitNumber: unit.unitNumber, reason: `Cannot transition from '${unit.status}' to '${status}'` });
        continue;
      }

      if (status === 'available' && activeLeaseUnitIds.has(unit.id)) {
        failed.push({
          unitId: unit.id,
          unitNumber: unit.unitNumber,
          reason: 'Unit has an active lease. Please terminate the lease or update unit status individually.',
        });
        continue;
      }

      await prisma.unitStatusHistory.create({
        data: { unitId: unit.id, fromStatus: unit.status, toStatus: status, reason, changedBy: userId },
      });
      await prisma.unit.update({ where: { id: unit.id }, data: { status } });
      if (shouldClearShopIdentity(unit.status, status)) await clearShopIdentityOp([unit.id]);
      updated.push(unit.id);
    }

    if (updated.length > 0) {
      await this.invalidateStatsCache(propertyId);
      invalidateMallPublicCache(propertyId);
    }

    return { updated, failed };
  }

  // ── Floor plan matrix ──────────────────────
  async getFloorPlan(propertyId: string, towerId?: string, floorScope?: number[] | null) {
    const where: Record<string, unknown> = { propertyId, deletedAt: null };
    if (towerId) where.towerId = towerId;
    if (floorScope) where.floorNumber = { in: floorScope };

    const units = await prisma.unit.findMany({
      where,
      select: {
        id: true, unitNumber: true, unitType: true, areaSqft: true,
        status: true, furnishing: true, floorNumber: true, floorLabel: true,
        floorPlanUrl: true, towerId: true,
        tower: { select: { id: true, name: true } },
      },
      orderBy: [{ floorNumber: 'desc' }, { unitNumber: 'asc' }],
    });

    // Group by floor
    const floorMap = new Map<number, typeof units>();
    for (const unit of units) {
      const floor = unit.floorNumber ?? 0;
      if (!floorMap.has(floor)) floorMap.set(floor, []);
      floorMap.get(floor)!.push(unit);
    }

    return {
      floors: Array.from(floorMap.entries()).map(([floorNumber, floorUnits]) => ({
        floorNumber,
        floorLabel: floorUnits[0]?.floorLabel ?? String(floorNumber),
        units: floorUnits,
      })),
    };
  }

  // ── Stats ──────────────────────────────────
  async getStats(propertyId: string, filters?: {
    towerId?: string;
    sectionId?: string;
    unitType?: string;
    floor?: number;
    search?: string;
    floorScope?: number[];
  }) {
    const hasFilters = Boolean(
      filters?.towerId ||
      filters?.sectionId ||
      filters?.unitType ||
      filters?.floor !== undefined ||
      filters?.search ||
      (filters?.floorScope && filters.floorScope.length > 0),
    );

    const cacheKey = `unit_stats:${propertyId}`;
    if (!hasFilters) {
      const cached = await redis.get(cacheKey);
      if (cached) {
        try { return JSON.parse(cached); } catch { /* fall through */ }
      }
    }

    const where = hasFilters
      ? this.buildListWhere(propertyId, filters!)
      : { propertyId, deletedAt: null };

    const statusCounts = await prisma.unit.groupBy({
      by: ['status'],
      where,
      _count: true,
    });

    const stats = { total: 0, available: 0, occupied: 0, reserved: 0, maintenance: 0, not_for_rent: 0 };
    for (const s of statusCounts) {
      (stats as any)[s.status] = s._count;
      stats.total += s._count;
    }

    const occupancyRate = stats.total > 0 ? Math.round((stats.occupied / stats.total) * 100) : 0;
    const result = { ...stats, occupancyRate };

    if (!hasFilters) {
      // Cache unfiltered property-wide stats for 60 seconds
      await redis.set(cacheKey, JSON.stringify(result), 'EX', 60);
    }

    return result;
  }

  /** Invalidate the unit stats cache for a property */
  async invalidateStatsCache(propertyId: string) {
    try {
      await redis.del(`unit_stats:${propertyId}`);
    } catch (e) {
      logger.warn('Failed to invalidate stats cache', e);
    }
    invalidateMallPublicCache(propertyId);
  }

  // ── Soft delete ─────────────────────────────
  async delete(propertyId: string, unitId: string, floorScope?: number[] | null) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, deletedAt: null } });
    if (!unit) throw AppError.notFound('Unit');
    this.assertFloorAllowed(floorScope, unit.floorNumber);

    if (await this.isUsedInParkingManagement(unitId)) {
      throw new AppError(403, 'PARKING_UNIT_LOCKED', 'This unit has zones/slots created under Parking Management and cannot be deleted here');
    }

    // TODO: block if has active lease (Phase 2.4)
    // Free up the unit number for reuse — the (unitNumber, propertyId) unique
    // constraint isn't scoped to deletedAt, so a soft-deleted unit would otherwise
    // keep blocking that exact number from ever being recreated.
    const archiveSuffix = `~del${unitId.slice(0, 8)}`;
    const archivedNumber = unit.unitNumber.length + archiveSuffix.length > 50
      ? `${unit.unitNumber.slice(0, 50 - archiveSuffix.length)}${archiveSuffix}`
      : `${unit.unitNumber}${archiveSuffix}`;
    await prisma.unit.update({ where: { id: unitId }, data: { deletedAt: new Date(), isActive: false, unitNumber: archivedNumber } });
    // Free up meter serial numbers so they can be reassigned to another unit
    await prisma.utilityMeter.updateMany({ where: { unitId, isActive: true }, data: { isActive: false } });
    await this.syncPropertyTotalUnits(propertyId);

    // Invalidate cached stats
    await this.invalidateStatsCache(propertyId);
  }

  // ── Floor plan upload ──────────────────────
  async uploadFloorPlan(propertyId: string, unitId: string, file: Express.Multer.File, floorScope?: number[] | null) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, deletedAt: null } });
    if (!unit) throw AppError.notFound('Unit');
    this.assertFloorAllowed(floorScope, unit.floorNumber);

    const fs = await import('fs/promises');
    const path = await import('path');
    const { resolveSafeUnitPhotoPath, detectSafeUnitPhotoMime } = await import('../../common/unitPhotoStore');
    const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
    const filename = `floor-plan${ext}`;
    const safePath = resolveSafeUnitPhotoPath(propertyId, unitId, filename);
    const verifiedMime = detectSafeUnitPhotoMime(file.buffer);
    if (!safePath || !verifiedMime) {
      throw AppError.validation('Only valid PNG, JPEG, WEBP, GIF, AVIF images or PDF files are allowed');
    }

    await fs.mkdir(safePath.uploadDir, { recursive: true });
    await fs.writeFile(safePath.filePath, file.buffer);
    await saveUnitPhotoBlob(propertyId, unitId, safePath.safeFilename, verifiedMime, file.buffer);

    const floorPlanUrl = `/uploads/units/${propertyId}/${unitId}/${safePath.safeFilename}?v=${Date.now()}`;
    const updated = await prisma.unit.update({ where: { id: unitId }, data: { floorPlanUrl } });
    invalidateMallPublicCache(propertyId);
    return updated;
  }

  async deleteFloorPlan(propertyId: string, unitId: string, floorScope?: number[] | null) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, deletedAt: null } });
    if (!unit) throw AppError.notFound('Unit');
    this.assertFloorAllowed(floorScope, unit.floorNumber);

    await deleteUnitPhotoBlob(unitId);
    try {
      const fs = await import('fs/promises');
      const path = await import('path');
      const uploadDir = path.join(process.cwd(), 'uploads', 'units', propertyId, unitId);
      await fs.rm(uploadDir, { recursive: true, force: true });
    } catch {
      /* ignore missing local directory */
    }

    const updated = await prisma.unit.update({ where: { id: unitId }, data: { floorPlanUrl: null } });
    invalidateMallPublicCache(propertyId);
    return updated;
  }

  // ── Amenities ──────────────────────────────
  async setAmenities(propertyId: string, companyId: string, unitId: string, amenities: string[]) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, companyId, deletedAt: null }, select: { id: true } });
    if (!unit) throw AppError.notFound('Unit');
    await prisma.unitAmenity.deleteMany({ where: { unitId: unit.id } });
    if (amenities.length > 0) {
      await prisma.unitAmenity.createMany({
        data: amenities.map((a) => ({ unitId: unit.id, amenity: a })),
      });
    }
    return prisma.unitAmenity.findMany({ where: { unitId: unit.id } });
  }

  // Unit types catalog
  async getUnitTypes() {
    return prisma.unitType.findMany({ where: { isActive: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }
}

// ══════════════════════════════════════════════
// METERS SERVICE
// ══════════════════════════════════════════════
export class MetersService {
  async findAll(unitId: string, propertyId: string, companyId: string) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, companyId, deletedAt: null }, select: { id: true } });
    if (!unit) throw AppError.notFound('Unit');
    return prisma.utilityMeter.findMany({ where: { unitId: unit.id, companyId, isActive: true }, orderBy: { createdAt: 'asc' } });
  }

  /** Coerce a date-only `installedAt` (e.g. "2026-08-27") into a full ISO-8601 DateTime Prisma accepts. */
  private normalizeMeterDto(dto: Record<string, unknown>): Record<string, unknown> {
    const installedAt = dto.installedAt;
    if (typeof installedAt === 'string' && installedAt.trim() !== '' && !installedAt.includes('T')) {
      return { ...dto, installedAt: new Date(`${installedAt}T00:00:00.000Z`) };
    }
    if (installedAt === '' || installedAt === null) {
      return { ...dto, installedAt: null };
    }
    return dto;
  }

  private isUnmeteredLightingSerial(meterType: string, serial?: string | null): boolean {
    const clean = String(serial ?? '').trim();
    return meterType === 'lighting' && (!clean || clean.startsWith('LIGHTING-'));
  }

  /**
   * Extracts the canonical Lighting Meter No from either a direct code ("LT-0001")
   * or a unit-scoped shared lighting serial ("LT-0001::79A646E3").
   */
  public extractLightingMeterCode(serial?: string | null): string {
    const clean = String(serial ?? '').trim();
    if (!clean || clean.startsWith('LIGHTING-')) return '';
    const sepIdx = clean.indexOf('::');
    return sepIdx >= 0 ? clean.slice(0, sepIdx).trim() : clean;
  }

  private encodeSharedLightingSerial(meterNo: string, unitId: string): string {
    return `${meterNo.trim()}::${unitId.slice(0, 8).toUpperCase()}`;
  }

  public buildLightingScheduleDescription(meterCode?: string | null): string {
    const clean = String(meterCode ?? '').trim();
    return clean ? `Lighting Meter (${clean})` : 'Lighting Meter';
  }

  /**
   * Resolves the Lighting MeterSetup (`meterType = 'lighting'`) for a unit meter and computes
   * its billing amount = Total Watt (`maintenanceFee`) × Rate (`rate`).
   * Returns null if this meter is not a Lighting Meter or its MeterSetup has no ChargeType.
   */
  async resolveLightingMeterCharge(
    unitId: string,
    propertyId: string,
    companyId: string,
    meterType: string,
    meterSerialNo?: string | null,
  ): Promise<{
    chargeTypeId: string;
    amount: number;
    departmentCenterId: string | null;
    costCenterId: string | null;
    meterCode: string;
    description: string;
  } | null> {
    const cleanSerial = String(meterSerialNo ?? '').trim();
    const isUnmetered = this.isUnmeteredLightingSerial(meterType, cleanSerial);
    const lightingCode = this.extractLightingMeterCode(cleanSerial);

    let setup = !isUnmetered && lightingCode
      ? await prisma.meterSetup.findFirst({
          where: {
            companyId,
            propertyId,
            meterNo: { equals: lightingCode, mode: 'insensitive' },
            meterType: 'lighting',
            isActive: true,
          },
          include: {
            chargeType: {
              select: { id: true, code: true, category: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
            },
          },
        })
      : null;

    if (!setup && isUnmetered) {
      const unit = await prisma.unit.findUnique({
        where: { id: unitId },
        select: { floorNumber: true },
      });
      if (unit?.floorNumber != null) {
        setup = await prisma.meterSetup.findFirst({
          where: {
            companyId,
            propertyId,
            meterType: 'lighting',
            isActive: true,
            floor: { floorNumber: unit.floorNumber },
          },
          include: {
            chargeType: {
              select: { id: true, code: true, category: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
            },
          },
        });
      }
      if (!setup) {
        setup = await prisma.meterSetup.findFirst({
          where: { companyId, propertyId, meterType: 'lighting', isActive: true, floorId: null },
          include: {
            chargeType: {
              select: { id: true, code: true, category: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
            },
          },
        });
      }
    }

    if (!setup || !setup.chargeTypeId || !setup.chargeType) return null;

    const code = (setup.chargeType.code || '').trim().toUpperCase();
    const cat = (setup.chargeType.category || '').trim().toLowerCase();
    if (code === 'RENT' || cat === 'rent') return null;

    const totalWatt = Number(setup.maintenanceFee || 0);
    const rate = Number(setup.rate || 0);
    const amount = Math.round(totalWatt * rate * 100) / 100;

    let departmentCenterId = setup.chargeType.departmentCenterId ?? null;
    let costCenterId = setup.chargeType.costCenterId ?? null;
    if ((!departmentCenterId || !costCenterId) && setup.chargeType.glAccountCode) {
      const glAcc = await prisma.glAccount.findFirst({
        where: { companyId, propertyId, code: setup.chargeType.glAccountCode, isActive: true },
        select: { departmentCenterId: true, costCenterId: true },
      });
      if (glAcc) {
        departmentCenterId = departmentCenterId ?? glAcc.departmentCenterId ?? null;
        costCenterId = costCenterId ?? glAcc.costCenterId ?? null;
      }
    }

    const resolvedCode = (setup.meterNo || lightingCode || '').trim();
    return {
      chargeTypeId: setup.chargeTypeId,
      amount,
      departmentCenterId,
      costCenterId,
      meterCode: resolvedCode,
      description: this.buildLightingScheduleDescription(resolvedCode),
    };
  }

  private computeNextActiveBillingDate(leaseStart: Date, _leaseEnd: Date | null, billingDay: number): Date {
    const day = Math.min(Math.max(billingDay || 1, 1), 28);
    const now = new Date();
    const base = leaseStart > now ? leaseStart : now;
    // Monthly bills are postpaid (in arrears): bill on billingDay of the following month
    return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, day));
  }

  /**
   * Syncs a Lighting Meter on a unit into:
   *  - Draft / Pending Approval / Approved leases -> Lease's Charges (`draft` BillingSchedule),
   *    which activate automatically into Billing Schedules / Direct Invoices according to
   *    ChargeCategory.monthly when the lease is activated.
   *  - Active leases -> Active monthly BillingSchedule directly.
   *
   * Each Lighting Meter code (e.g. LT-0001, LT-0002) maintains its own schedule identified by
   * `description = "Lighting Meter (<code >)"`, so assigning multiple Lighting Meters to a unit
   * creates separate schedules without overwriting existing ones.
   */
  public async syncLightingMeterToLeaseSchedules(
    unitId: string,
    propertyId: string,
    companyId: string,
    meterType: string,
    meterSerialNo: string,
    userId?: string,
    previousMeterCode?: string | null,
  ): Promise<void> {
    const lightingCharge = await this.resolveLightingMeterCharge(
      unitId,
      propertyId,
      companyId,
      meterType,
      meterSerialNo,
    );
    if (!lightingCharge) return;

    const targetDesc = lightingCharge.description;
    const prevDesc = previousMeterCode ? this.buildLightingScheduleDescription(previousMeterCode) : null;

    // Check if other active Lighting Meters exist on this unit (for safe legacy 'Lighting Meter' matching)
    const unitLightingMeters = await prisma.utilityMeter.findMany({
      where: { unitId, isActive: true, meterType: 'lighting' },
      select: { meterSerialNo: true },
    });
    const currentCodeLower = lightingCharge.meterCode.toLowerCase();
    const otherActiveLightingCount = unitLightingMeters.filter((m) => {
      const code = this.extractLightingMeterCode(m.meterSerialNo).toLowerCase();
      return code !== currentCodeLower;
    }).length;

    const leases = await prisma.lease.findMany({
      where: {
        companyId,
        unitId,
        deletedAt: null,
        status: { in: ['draft', 'pending_approval', 'approved', 'active'] },
      },
      select: {
        id: true,
        tenantId: true,
        status: true,
        currency: true,
        billingCycle: true,
        billingDay: true,
        paymentDueDays: true,
        startDate: true,
        endDate: true,
      },
    });
    if (leases.length === 0) return;

    for (const lease of leases) {
      const isDraftLike = ['draft', 'pending_approval', 'approved'].includes(lease.status);
      const statusFilter = isDraftLike ? 'draft' : { in: ['active', 'confirmed', 'paused'] };

      const matchDescriptions = [targetDesc, ...(prevDesc && prevDesc !== targetDesc ? [prevDesc] : [])];
      let existing = await prisma.billingSchedule.findFirst({
        where: {
          leaseId: lease.id,
          status: statusFilter,
          description: { in: matchDescriptions },
        },
      });

      // Backward compatibility: if this unit has only 1 active Lighting Meter, match legacy 'Lighting Meter' row
      if (!existing && otherActiveLightingCount === 0) {
        existing = await prisma.billingSchedule.findFirst({
          where: {
            leaseId: lease.id,
            status: statusFilter,
            description: 'Lighting Meter',
          },
        });
      }

      if (existing) {
        const amountOrChargeChanged =
          Number(existing.amount) !== lightingCharge.amount ||
          existing.chargeTypeId !== lightingCharge.chargeTypeId;
        const shouldResetConfirmed = !isDraftLike && existing.status === 'confirmed' && amountOrChargeChanged;

        await prisma.billingSchedule.update({
          where: { id: existing.id },
          data: {
            chargeTypeId: lightingCharge.chargeTypeId,
            amount: lightingCharge.amount,
            departmentCenterId: lightingCharge.departmentCenterId,
            costCenterId: lightingCharge.costCenterId,
            description: targetDesc,
            ...(shouldResetConfirmed ? { status: 'active' } : {}),
          },
        });
        if (shouldResetConfirmed) {
          await prisma.$executeRaw`
            UPDATE "billing_schedules"
            SET "current_bill_start_date" = NULL, "current_bill_end_date" = NULL
            WHERE "id" = ${existing.id}::uuid
          `.catch(() => {});
        }
      } else if (isDraftLike) {
        const createdSchedule = await prisma.billingSchedule.create({
          data: {
            companyId,
            propertyId,
            unitId,
            tenantId: lease.tenantId,
            leaseId: lease.id,
            departmentCenterId: lightingCharge.departmentCenterId,
            costCenterId: lightingCharge.costCenterId,
            chargeTypeId: lightingCharge.chargeTypeId,
            amount: lightingCharge.amount,
            quantity: 1,
            currency: lease.currency || 'USD',
            billingCycle: lease.billingCycle || 'monthly',
            billingDay: lease.billingDay || 1,
            paymentDueDays: lease.paymentDueDays || 7,
            startDate: lease.startDate,
            endDate: lease.endDate,
            description: targetDesc,
            createdBy: userId ?? null,
            status: 'draft',
          },
        });
        await setScheduleTypeByIds(createdSchedule.id, 'lease_activation');
      } else if (lease.status === 'active') {
        const nextBillingDate = this.computeNextActiveBillingDate(
          new Date(lease.startDate),
          lease.endDate ? new Date(lease.endDate) : null,
          lease.billingDay || 1,
        );
        const createdSchedule = await prisma.billingSchedule.create({
          data: {
            companyId,
            propertyId,
            unitId,
            tenantId: lease.tenantId,
            leaseId: lease.id,
            departmentCenterId: lightingCharge.departmentCenterId,
            costCenterId: lightingCharge.costCenterId,
            chargeTypeId: lightingCharge.chargeTypeId,
            amount: lightingCharge.amount,
            quantity: 1,
            currency: lease.currency || 'USD',
            billingCycle: 'monthly',
            billingDay: lease.billingDay || 1,
            paymentDueDays: lease.paymentDueDays || 7,
            startDate: lease.startDate,
            endDate: lease.endDate,
            nextBillingDate,
            description: targetDesc,
            createdBy: userId ?? null,
            status: 'active',
          },
        });
        await setScheduleTypeByIds(createdSchedule.id, 'lease_activation');
      }
    }
  }

  /**
   * Removes the auto-created Lighting Meter draft Lease Charge (and cancels the auto-created
   * active/confirmed/paused Lighting Meter schedule) for the removed Lighting Meter code.
   * Only removes legacy 'Lighting Meter' rows when no other active Lighting Meter remains on the unit.
   */
  private async removeLightingMeterFromLeaseSchedules(
    unitId: string,
    propertyId: string,
    companyId: string,
    removedMeterSerialNo?: string | null,
  ): Promise<void> {
    const removedCode = this.extractLightingMeterCode(removedMeterSerialNo);
    const remainingMeters = await prisma.utilityMeter.findMany({
      where: { unitId, isActive: true, meterType: 'lighting' },
      select: { meterType: true, meterSerialNo: true },
    });

    // If another active meter on the unit still carries the exact same lighting code, keep its schedule
    if (
      removedCode &&
      remainingMeters.some(
        (m) => this.extractLightingMeterCode(m.meterSerialNo).toLowerCase() === removedCode.toLowerCase(),
      )
    ) {
      return;
    }

    let hasAnyOtherActiveLighting = false;
    for (const m of remainingMeters) {
      const stillLighting = await this.resolveLightingMeterCharge(
        unitId,
        propertyId,
        companyId,
        m.meterType,
        m.meterSerialNo,
      );
      if (stillLighting) {
        hasAnyOtherActiveLighting = true;
        break;
      }
    }

    const descriptionsToRemove: string[] = [];
    if (removedCode) {
      descriptionsToRemove.push(this.buildLightingScheduleDescription(removedCode));
    }
    if (!hasAnyOtherActiveLighting) {
      descriptionsToRemove.push('Lighting Meter');
    }
    if (descriptionsToRemove.length === 0) return;

    const leases = await prisma.lease.findMany({
      where: {
        companyId,
        unitId,
        deletedAt: null,
        status: { in: ['draft', 'pending_approval', 'approved', 'active'] },
      },
      select: { id: true, status: true },
    });
    if (leases.length === 0) return;

    const draftLeaseIds = leases
      .filter((l) => ['draft', 'pending_approval', 'approved'].includes(l.status))
      .map((l) => l.id);
    const activeLeaseIds = leases.filter((l) => l.status === 'active').map((l) => l.id);

    if (draftLeaseIds.length > 0) {
      await prisma.billingSchedule.deleteMany({
        where: {
          leaseId: { in: draftLeaseIds },
          status: 'draft',
          description: { in: descriptionsToRemove },
        },
      });
    }

    if (activeLeaseIds.length > 0) {
      await prisma.billingSchedule.updateMany({
        where: {
          leaseId: { in: activeLeaseIds },
          status: { in: ['active', 'confirmed', 'paused'] },
          description: { in: descriptionsToRemove },
        },
        data: { status: 'cancelled', nextBillingDate: null },
      });
    }
  }

  async create(unitId: string, propertyId: string, companyId: string, dtoRaw: Record<string, unknown>, userId?: string) {
    const dto = this.normalizeMeterDto(dtoRaw);
    const rawSerial = String(dto.meterSerialNo ?? '').trim();
    const rawCode = this.extractLightingMeterCode(rawSerial);
    const matchedLightingSetup = rawCode
      ? await prisma.meterSetup.findFirst({
          where: {
            companyId,
            propertyId,
            meterNo: { equals: rawCode, mode: 'insensitive' },
            meterType: 'lighting',
            isActive: true,
          },
          select: { id: true, meterNo: true },
        })
      : null;

    const isSharedLighting = Boolean(matchedLightingSetup);
    const isUnmeteredLighting = !isSharedLighting && dto.meterType === 'lighting' && !rawSerial;
    const displaySerial = matchedLightingSetup ? matchedLightingSetup.meterNo : rawSerial;
    const resolvedSerial = isSharedLighting
      ? this.encodeSharedLightingSerial(matchedLightingSetup!.meterNo, unitId)
      : isUnmeteredLighting
        ? `LIGHTING-${unitId.slice(0, 8).toUpperCase()}`
        : rawSerial;
    dto.meterSerialNo = resolvedSerial;

    // Same Meter No on the SAME unit is never allowed (regardless of category)
    const sameUnitSerial = await prisma.utilityMeter.findFirst({
      where: { unitId, meterSerialNo: resolvedSerial, isActive: true },
    });
    if (sameUnitSerial) {
      throw new AppError(
        409,
        'METER_SERIAL_EXISTS',
        isUnmeteredLighting
          ? 'Lighting Meter is already assigned to this unit'
          : `Meter No. "${displaySerial}" is already assigned to this unit`,
      );
    }

    // Physical meters are 1-to-1 per unit; shared Lighting Meter codes (LT-0001) can be assigned across multiple units
    if (!isSharedLighting) {
      const duplicateSerial = await prisma.utilityMeter.findFirst({
        where: {
          propertyId, meterSerialNo: resolvedSerial, isActive: true,
          unit: { deletedAt: null },
        },
        include: { unit: { select: { unitNumber: true } } },
      });
      if (duplicateSerial) {
        const unitNo = duplicateSerial.unit?.unitNumber ?? 'another unit';
        throw new AppError(409, 'METER_SERIAL_EXISTS', `Meter No. "${resolvedSerial}" is already assigned to Unit ${unitNo}`);
      }
    }

    // Any other existing row for this serial+property — either soft-deleted, or left
    // orphaned (still isActive) on a unit that has since been deleted — reassign it to
    // this unit instead of inserting, since (meterSerialNo, propertyId) is unique.
    const existing = await prisma.utilityMeter.findFirst({
      where: { propertyId, meterSerialNo: resolvedSerial },
    });
    const saved = existing
      ? await prisma.utilityMeter.update({
          where: { id: existing.id },
          data: {
            lastReading: null, lastReadingStartDate: null, lastReadingDate: null,
            ...dto as any, unitId, propertyId, companyId, isActive: true,
          },
        })
      : await prisma.utilityMeter.create({ data: { unitId, propertyId, companyId, ...dto as any } });

    await this.syncLightingMeterToLeaseSchedules(
      unitId,
      propertyId,
      companyId,
      saved.meterType,
      saved.meterSerialNo,
      userId,
    ).catch((err) => logger.warn(`Lighting meter lease sync warning (unit ${unitId}): ${err?.message || err}`));

    return saved;
  }

  async update(meterId: string, unitId: string, propertyId: string, companyId: string, dtoRaw: Record<string, unknown>, userId: string) {
    const dto = this.normalizeMeterDto(stripServerKeys(dtoRaw, ['unitId', 'propertyId']));
    const meter = await prisma.utilityMeter.findFirst({ where: { id: meterId, unitId, propertyId, companyId } });
    if (!meter) throw AppError.notFound('Meter');

    const prevWasLighting = Boolean(
      await this.resolveLightingMeterCharge(
        unitId,
        meter.propertyId,
        meter.companyId,
        meter.meterType,
        meter.meterSerialNo,
      ),
    );

    const nextType = (dto.meterType as string) ?? meter.meterType;
    if (dto.meterSerialNo !== undefined) {
      const rawSerial = String(dto.meterSerialNo ?? '').trim();
      const rawCode = this.extractLightingMeterCode(rawSerial);
      const matchedLightingSetup = rawCode
        ? await prisma.meterSetup.findFirst({
            where: {
              companyId: meter.companyId,
              propertyId: meter.propertyId,
              meterNo: { equals: rawCode, mode: 'insensitive' },
              meterType: 'lighting',
              isActive: true,
            },
            select: { id: true, meterNo: true },
          })
        : null;

      const isSharedLighting = Boolean(matchedLightingSetup);
      const displaySerial = matchedLightingSetup ? matchedLightingSetup.meterNo : rawSerial;
      const resolvedSerial = isSharedLighting
        ? this.encodeSharedLightingSerial(matchedLightingSetup!.meterNo, unitId)
        : nextType === 'lighting' && !rawSerial
          ? `LIGHTING-${unitId.slice(0, 8).toUpperCase()}`
          : rawSerial;
      dto.meterSerialNo = resolvedSerial;

      const sameUnitDup = await prisma.utilityMeter.findFirst({
        where: { unitId, meterSerialNo: resolvedSerial, isActive: true, id: { not: meterId } },
      });
      if (sameUnitDup) {
        throw new AppError(
          409,
          'METER_SERIAL_EXISTS',
          `Meter No. "${displaySerial || 'Lighting'}" is already assigned to this unit`,
        );
      }
      if (!isSharedLighting) {
        const otherUnitDup = await prisma.utilityMeter.findFirst({
          where: {
            propertyId: meter.propertyId,
            meterSerialNo: resolvedSerial,
            isActive: true,
            id: { not: meterId },
            unit: { deletedAt: null },
          },
          include: { unit: { select: { unitNumber: true } } },
        });
        if (otherUnitDup) {
          const unitNo = otherUnitDup.unit?.unitNumber ?? 'another unit';
          throw new AppError(409, 'METER_SERIAL_EXISTS', `Meter No. "${resolvedSerial}" is already assigned to Unit ${unitNo}`);
        }
      }
    }

    let updated;
    if ('lastReading' in dto) {
      const [u] = await prisma.$transaction([
        prisma.utilityMeter.update({ where: { id: meterId }, data: dto as any }),
        prisma.meterReadingHistory.create({
          data: {
            meterId,
            unitId,
            meterType: meter.meterType,
            meterSerialNo: meter.meterSerialNo,
            readingValue: dto.lastReading as number,
            startDate: dto.lastReadingStartDate ? new Date(dto.lastReadingStartDate as string) : null,
            endDate: dto.lastReadingDate ? new Date(dto.lastReadingDate as string) : null,
            recordedBy: userId,
          },
        }),
      ]);
      updated = u;
    } else {
      updated = await prisma.utilityMeter.update({ where: { id: meterId }, data: dto as any });
    }

    const nextIsLighting = Boolean(
      await this.resolveLightingMeterCharge(
        unitId,
        updated.propertyId,
        updated.companyId,
        updated.meterType,
        updated.meterSerialNo,
      ),
    );

    if (nextIsLighting) {
      await this.syncLightingMeterToLeaseSchedules(
        unitId,
        updated.propertyId,
        updated.companyId,
        updated.meterType,
        updated.meterSerialNo,
        userId,
      ).catch((err) => logger.warn(`Lighting meter lease sync warning (unit ${unitId}): ${err?.message || err}`));
    } else if (prevWasLighting) {
      await this.removeLightingMeterFromLeaseSchedules(
        unitId,
        meter.propertyId,
        meter.companyId,
        meter.meterSerialNo,
      ).catch((err) => logger.warn(`Lighting meter lease remove warning (unit ${unitId}): ${err?.message || err}`));
    }

    return updated;
  }

  async delete(meterId: string, unitId: string, propertyId: string, companyId: string) {
    const meter = await prisma.utilityMeter.findFirst({ where: { id: meterId, unitId, propertyId, companyId } });
    if (!meter) throw AppError.notFound('Meter');
    const wasLighting = Boolean(
      await this.resolveLightingMeterCharge(
        unitId,
        meter.propertyId,
        meter.companyId,
        meter.meterType,
        meter.meterSerialNo,
      ),
    );
    await prisma.utilityMeter.update({ where: { id: meterId }, data: { isActive: false } });

    if (wasLighting) {
      await this.removeLightingMeterFromLeaseSchedules(
        unitId,
        meter.propertyId,
        meter.companyId,
        meter.meterSerialNo,
      ).catch((err) => logger.warn(`Lighting meter lease remove warning (unit ${unitId}): ${err?.message || err}`));
    }
  }
}

export const towersService = new TowersService();
export const unitsService  = new UnitsService();
export const metersService = new MetersService();

// ═══════════════════════════════════════════════════
// UNIT CHARGES SERVICE
// ═══════════════════════════════════════════════════
export class UnitChargesService {
  private isRentChargeType(ct: { code?: string | null; category?: string | null }): boolean {
    const code = (ct.code || '').trim().toUpperCase();
    const cat = (ct.category || '').trim().toLowerCase();
    return code === 'RENT' || cat === 'rent';
  }

  private async resolveChargeTypeCenters(
    companyId: string,
    propertyId: string,
    chargeType: { glAccountCode?: string | null; departmentCenterId?: string | null; costCenterId?: string | null },
  ): Promise<{ departmentCenterId: string | null; costCenterId: string | null }> {
    let departmentCenterId = chargeType.departmentCenterId ?? null;
    let costCenterId = chargeType.costCenterId ?? null;
    if ((!departmentCenterId || !costCenterId) && chargeType.glAccountCode) {
      const glAcc = await prisma.glAccount.findFirst({
        where: {
          companyId,
          propertyId,
          code: chargeType.glAccountCode,
          isActive: true,
        },
        select: { departmentCenterId: true, costCenterId: true },
      });
      if (glAcc) {
        departmentCenterId = departmentCenterId ?? glAcc.departmentCenterId ?? null;
        costCenterId = costCenterId ?? glAcc.costCenterId ?? null;
      }
    }
    return { departmentCenterId, costCenterId };
  }

  private async syncChargeToDraftLeases(
    tx: Prisma.TransactionClient,
    params: {
      companyId: string;
      propertyId: string;
      unitId: string;
      chargeType: { id: string; code?: string | null; category?: string | null };
      amount: number;
      departmentCenterId: string | null;
      costCenterId: string | null;
      userId: string;
      previousChargeTypeId?: string | null;
    },
  ): Promise<void> {
    const {
      companyId,
      propertyId,
      unitId,
      chargeType,
      amount,
      departmentCenterId,
      costCenterId,
      userId,
      previousChargeTypeId,
    } = params;

    const draftLeases = await tx.lease.findMany({
      where: {
        unitId,
        companyId,
        status: 'draft',
        deletedAt: null,
      },
      select: {
        id: true,
        tenantId: true,
        currency: true,
        billingCycle: true,
        billingDay: true,
        paymentDueDays: true,
        startDate: true,
        endDate: true,
      },
    });
    if (draftLeases.length === 0) return;

    const isRent = this.isRentChargeType(chargeType);
    const changedChargeType = Boolean(previousChargeTypeId && previousChargeTypeId !== chargeType.id);

    for (const draftLease of draftLeases) {
      if (isRent) {
        // Rent is stored as Lease base rent, not as a non-rent draft billingSchedule
        if (changedChargeType && previousChargeTypeId) {
          await tx.billingSchedule.deleteMany({
            where: {
              leaseId: draftLease.id,
              unitId,
              chargeTypeId: previousChargeTypeId,
              status: 'draft',
            },
          });
        }
        continue;
      }

      const existingTarget = await tx.billingSchedule.findFirst({
        where: {
          leaseId: draftLease.id,
          chargeTypeId: chargeType.id,
          status: 'draft',
        },
        select: { id: true },
      });

      if (changedChargeType && previousChargeTypeId) {
        const existingPrev = await tx.billingSchedule.findFirst({
          where: {
            leaseId: draftLease.id,
            chargeTypeId: previousChargeTypeId,
            status: 'draft',
          },
          select: { id: true },
        });

        if (existingTarget) {
          await tx.billingSchedule.update({
            where: { id: existingTarget.id },
            data: { amount, departmentCenterId, costCenterId },
          });
          if (existingPrev) {
            await tx.billingSchedule.delete({ where: { id: existingPrev.id } });
          }
          continue;
        }

        if (existingPrev) {
          await tx.billingSchedule.update({
            where: { id: existingPrev.id },
            data: {
              chargeTypeId: chargeType.id,
              amount,
              departmentCenterId,
              costCenterId,
            },
          });
          continue;
        }
      }

      if (existingTarget) {
        await tx.billingSchedule.update({
          where: { id: existingTarget.id },
          data: { amount, departmentCenterId, costCenterId },
        });
      } else {
        const createdSchedule = await tx.billingSchedule.create({
          data: {
            companyId,
            propertyId,
            unitId,
            tenantId: draftLease.tenantId,
            leaseId: draftLease.id,
            departmentCenterId,
            costCenterId,
            chargeTypeId: chargeType.id,
            amount,
            quantity: 1,
            currency: draftLease.currency || 'USD',
            billingCycle: draftLease.billingCycle || 'monthly',
            billingDay: draftLease.billingDay || 1,
            paymentDueDays: draftLease.paymentDueDays || 7,
            startDate: draftLease.startDate,
            endDate: draftLease.endDate,
            createdBy: userId,
            status: 'draft',
          },
        });
        await setScheduleTypeByIds(createdSchedule.id, 'lease_activation', tx);
      }
    }
  }

  async findAll(unitId: string, propertyId: string, companyId: string) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, companyId, deletedAt: null }, select: { id: true } });
    if (!unit) throw AppError.notFound('Unit');
    return prisma.unitCharge.findMany({
      where: { unitId: unit.id },
      include: { chargeType: { select: { id: true, code: true, name: true, category: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(
    unitId: string,
    propertyId: string,
    companyId: string,
    dto: {
      chargeTypeId: string;
      calculationType?: 'fixed' | 'per_sqft';
      rate?: number | null;
      amount: number;
      startDate?: string | null;
    },
    userId: string,
  ) {
    const unit = await prisma.unit.findFirst({
      where: { id: unitId, propertyId, companyId, deletedAt: null },
      select: { id: true, companyId: true, propertyId: true, status: true, areaSqft: true },
    });
    if (!unit) throw new AppError(404, 'NOT_FOUND', 'Unit not found');

    const chargeType = await prisma.chargeType.findFirst({
      where: { id: dto.chargeTypeId, OR: [{ companyId }, { companyId: null }] },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        glAccountCode: true,
        departmentCenterId: true,
        costCenterId: true,
      },
    });
    if (!chargeType) throw new AppError(404, 'NOT_FOUND', 'Charge type not found');

    const calcType = dto.calculationType === 'per_sqft' ? 'per_sqft' : 'fixed';
    const areaSqft = Number(unit.areaSqft || 0);
    const rateVal = dto.rate != null ? Number(dto.rate) : Number(dto.amount);
    const computedAmount = calcType === 'per_sqft'
      ? Math.round(rateVal * areaSqft * 100) / 100
      : Number(dto.amount);

    // Check if the unit is occupied and has an active lease
    const activeLease = unit.status === 'occupied'
      ? await prisma.lease.findFirst({
          where: {
            unitId,
            companyId: unit.companyId,
            status: 'active',
            deletedAt: null,
          },
          orderBy: { startDate: 'desc' },
          select: {
            id: true,
            tenantId: true,
            currency: true,
            billingCycle: true,
            billingDay: true,
            paymentDueDays: true,
            startDate: true,
            endDate: true,
          },
        })
      : null;

    let scheduleStartDate: Date | null = null;
    let scheduleBillingDay = 1;
    let departmentCenterId = chargeType.departmentCenterId ?? null;
    let costCenterId = chargeType.costCenterId ?? null;

    if (activeLease) {
      const rawDate = typeof dto.startDate === 'string' ? dto.startDate.trim() : '';
      if (!rawDate) {
        throw new AppError(
          400,
          'START_DATE_REQUIRED',
          'Start / Billing Date is required when adding a charge to an occupied unit with an active lease',
        );
      }
      const dateStr = rawDate.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        throw new AppError(400, 'INVALID_START_DATE', 'Invalid Start / Billing Date format (expected YYYY-MM-DD)');
      }
      const parsedDate = new Date(`${dateStr}T00:00:00.000Z`);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new AppError(400, 'INVALID_START_DATE', 'Invalid Start / Billing Date');
      }

      const leaseStartStr = new Date(activeLease.startDate).toISOString().slice(0, 10);
      const leaseEndStr = new Date(activeLease.endDate).toISOString().slice(0, 10);
      const leaseStartUtc = new Date(`${leaseStartStr}T00:00:00.000Z`);
      const leaseEndUtc = new Date(`${leaseEndStr}T00:00:00.000Z`);
      if (parsedDate < leaseStartUtc || parsedDate > leaseEndUtc) {
        throw new AppError(
          400,
          'DATE_OUT_OF_LEASE_RANGE',
          `Start / Billing Date must be between ${leaseStartStr} and ${leaseEndStr}`,
        );
      }

      scheduleStartDate = parsedDate;
      scheduleBillingDay = Math.min(Math.max(parsedDate.getUTCDate(), 1), 28);
    }

    const resolvedCenters = await this.resolveChargeTypeCenters(unit.companyId, unit.propertyId, chargeType);
    departmentCenterId = resolvedCenters.departmentCenterId;
    costCenterId = resolvedCenters.costCenterId;
    const categoryMap = activeLease
      ? await resolveChargeCategoryMap(unit.companyId, unit.propertyId)
      : null;
    const isMonthlyChargeCategory = categoryMap ? isCategoryMonthly(categoryMap, chargeType.category) : false;

    await ensureScheduleTypeColumn();

    return prisma.$transaction(async (tx) => {
      const charge = await tx.unitCharge.create({
        data: {
          unitId,
          chargeTypeId: dto.chargeTypeId,
          calculationType: calcType,
          rate: calcType === 'per_sqft' ? rateVal : null,
          amount: computedAmount,
        },
        include: { chargeType: { select: { id: true, code: true, name: true, category: true } } },
      });

      // Write audit history
      await tx.unitChargeHistory.create({
        data: {
          unitId,
          chargeId: charge.id,
          action: 'added',
          chargeTypeId: dto.chargeTypeId,
          amount: computedAmount,
          changedBy: userId,
        },
      });

      // Occupied unit: generate ONLY a standalone BillingSchedule (leaseId = null) so the active lease itself is unaffected.
      // Monthly categories bill postpaid (nextBillingDate = startDate + 1 month) through lease endDate;
      // non-monthly categories bill once on the chosen Start / Billing Date (endDate = startDate).
      if (activeLease && scheduleStartDate) {
        const existingSchedule = await tx.billingSchedule.findFirst({
          where: {
            unitId,
            tenantId: activeLease.tenantId,
            leaseId: null,
            chargeTypeId: dto.chargeTypeId,
            status: { in: ['active', 'confirmed', 'paused'] },
          },
        });
        const nonMonthlyCycle = activeLease.billingCycle && activeLease.billingCycle !== 'monthly'
          ? activeLease.billingCycle
          : 'annual';
        const effectiveCycle = existingSchedule?.billingCycle || (isMonthlyChargeCategory ? 'monthly' : nonMonthlyCycle);
        const scheduleEndDate = isMonthlyChargeCategory ? activeLease.endDate : scheduleStartDate;
        // Monthly charges are postpaid (next billing date = start date + 1 month); non-monthly bills on startDate
        const nextMonthTotal = scheduleStartDate.getUTCFullYear() * 12 + scheduleStartDate.getUTCMonth() + 1;
        const nextMonthYear = Math.floor(nextMonthTotal / 12);
        const nextMonthIdx = nextMonthTotal % 12;
        const nextMonthMaxDay = new Date(Date.UTC(nextMonthYear, nextMonthIdx + 1, 0)).getUTCDate();
        const scheduleNextBillingDate = effectiveCycle === 'monthly'
          ? new Date(Date.UTC(nextMonthYear, nextMonthIdx, Math.min(scheduleBillingDay, nextMonthMaxDay)))
          : scheduleStartDate;

        if (existingSchedule) {
          await tx.billingSchedule.update({
            where: { id: existingSchedule.id },
            data: {
              amount: computedAmount,
              startDate: scheduleStartDate,
              endDate: scheduleEndDate,
              nextBillingDate: scheduleNextBillingDate,
              billingDay: scheduleBillingDay,
              departmentCenterId,
              costCenterId,
              status: 'active',
            },
          });
        } else {
          const createdSchedule = await tx.billingSchedule.create({
            data: {
              companyId: unit.companyId,
              propertyId: unit.propertyId,
              unitId,
              tenantId: activeLease.tenantId,
              leaseId: null,
              departmentCenterId,
              costCenterId,
              chargeTypeId: dto.chargeTypeId,
              amount: computedAmount,
              quantity: 1,
              currency: activeLease.currency || 'USD',
              billingCycle: effectiveCycle,
              billingDay: scheduleBillingDay,
              paymentDueDays: activeLease.paymentDueDays || 7,
              startDate: scheduleStartDate,
              endDate: scheduleEndDate,
              nextBillingDate: scheduleNextBillingDate,
              createdBy: userId,
              status: 'active',
            },
          });
          await setScheduleTypeByIds(createdSchedule.id, 'lease_activation', tx);
        }
      }

      // Auto-sync to any draft leases on this unit (uses draft lease startDate/endDate/billingDay)
      await this.syncChargeToDraftLeases(tx, {
        companyId: unit.companyId,
        propertyId: unit.propertyId,
        unitId,
        chargeType,
        amount: computedAmount,
        departmentCenterId,
        costCenterId,
        userId,
      });

      return charge;
    });
  }

  async update(
    unitId: string,
    propertyId: string,
    companyId: string,
    chargeId: string,
    dto: { chargeTypeId?: string; calculationType?: 'fixed' | 'per_sqft'; rate?: number | null; amount?: number; syncSchedules?: boolean },
    userId: string,
  ) {
    const unit = await prisma.unit.findFirst({
      where: { id: unitId, propertyId, companyId, deletedAt: null },
      select: { id: true, companyId: true, propertyId: true, areaSqft: true },
    });
    if (!unit) throw new AppError(404, 'NOT_FOUND', 'Unit not found');

    const charge = await prisma.unitCharge.findFirst({ where: { id: chargeId, unitId: unit.id } });
    if (!charge) throw new AppError(404, 'NOT_FOUND', 'Unit charge not found');

    const effectiveChargeTypeId = dto.chargeTypeId ?? charge.chargeTypeId;
    const chargeType = await prisma.chargeType.findFirst({
      where: { id: effectiveChargeTypeId, OR: [{ companyId }, { companyId: null }] },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        glAccountCode: true,
        departmentCenterId: true,
        costCenterId: true,
      },
    });
    if (!chargeType) throw new AppError(404, 'NOT_FOUND', 'Charge type not found');
    const areaSqft = Number(unit.areaSqft || 0);

    const effectiveCalcType = (dto.calculationType ?? charge.calculationType ?? 'fixed') === 'per_sqft' ? 'per_sqft' : 'fixed';

    let effectiveRate: number | null = null;
    let effectiveAmount = dto.amount ?? Number(charge.amount);

    if (effectiveCalcType === 'per_sqft') {
      effectiveRate = dto.rate != null
        ? Number(dto.rate)
        : (charge.rate != null ? Number(charge.rate) : effectiveAmount);
      // If rate or calculationType was supplied, compute amount = rate * areaSqft
      // (unless only amount was overridden from e.g. CreateLeasePage, in which case also back-compute rate if areaSqft > 0)
      if (dto.rate != null || dto.calculationType !== undefined) {
        effectiveAmount = Math.round(effectiveRate * areaSqft * 100) / 100;
      } else if (dto.amount !== undefined && areaSqft > 0) {
        effectiveRate = Math.round((Number(dto.amount) / areaSqft) * 100) / 100;
      }
    }

    const { departmentCenterId, costCenterId } = await this.resolveChargeTypeCenters(
      unit.companyId,
      unit.propertyId,
      chargeType,
    );

    await ensureScheduleTypeColumn();

    return prisma.$transaction(async (tx) => {
      const updated = await tx.unitCharge.update({
        where: { id: chargeId },
        data: {
          ...(dto.chargeTypeId && { chargeTypeId: dto.chargeTypeId }),
          calculationType: effectiveCalcType,
          rate: effectiveRate,
          amount: effectiveAmount,
        },
        include: { chargeType: { select: { id: true, code: true, name: true, category: true } } },
      });

      // Write audit history for modification
      await tx.unitChargeHistory.create({
        data: {
          unitId,
          chargeId,
          action: 'modified',
          chargeTypeId: effectiveChargeTypeId,
          amount: effectiveAmount,
          oldChargeTypeId: charge.chargeTypeId,
          oldAmount: charge.amount,
          changedBy: userId,
        },
      });

      // Sync active billing schedules for this unit + charge type if requested
      if (dto.syncSchedules) {
        await tx.billingSchedule.updateMany({
          where: {
            unitId,
            chargeTypeId: effectiveChargeTypeId,
            status: { in: ['active', 'confirmed'] },
          },
          // Amount changed: confirmed schedules go back to Active for re-review
          data: { amount: effectiveAmount, status: 'active' },
        });
      }

      // Always auto-sync changes to any draft leases on this unit
      await this.syncChargeToDraftLeases(tx, {
        companyId: unit.companyId,
        propertyId: unit.propertyId,
        unitId,
        chargeType,
        amount: effectiveAmount,
        departmentCenterId,
        costCenterId,
        userId,
        previousChargeTypeId: charge.chargeTypeId,
      });

      return updated;
    });
  }

  async delete(unitId: string, propertyId: string, companyId: string, chargeId: string) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, propertyId, companyId, deletedAt: null }, select: { id: true } });
    if (!unit) throw new AppError(404, 'NOT_FOUND', 'Unit not found');
    const charge = await prisma.unitCharge.findFirst({ where: { id: chargeId, unitId: unit.id } });
    if (!charge) throw new AppError(404, 'NOT_FOUND', 'Unit charge not found');

    await prisma.$transaction(async (tx) => {
      await tx.unitCharge.delete({ where: { id: chargeId } });

      // Auto-sync removal to any draft leases on this unit
      const draftLeases = await tx.lease.findMany({
        where: { unitId, status: 'draft', deletedAt: null },
        select: { id: true },
      });
      if (draftLeases.length === 0) return;

      const draftLeaseIds = draftLeases.map((l) => l.id);
      const remainingSameType = await tx.unitCharge.findFirst({
        where: { unitId, chargeTypeId: charge.chargeTypeId },
        orderBy: { createdAt: 'desc' },
        select: { amount: true },
      });

      if (remainingSameType) {
        await tx.billingSchedule.updateMany({
          where: {
            leaseId: { in: draftLeaseIds },
            unitId,
            chargeTypeId: charge.chargeTypeId,
            status: 'draft',
          },
          data: { amount: Number(remainingSameType.amount) },
        });
      } else {
        await tx.billingSchedule.deleteMany({
          where: {
            leaseId: { in: draftLeaseIds },
            unitId,
            chargeTypeId: charge.chargeTypeId,
            status: 'draft',
          },
        });
      }
    });
  }
}

export const unitChargesService = new UnitChargesService();
