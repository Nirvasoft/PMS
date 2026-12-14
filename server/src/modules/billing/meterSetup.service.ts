import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { metersService } from '../units/units.service';

export class MeterSetupService {
  async findAll(companyId: string, query: { propertyId?: string }) {
    return prisma.meterSetup.findMany({
      where: {
        companyId,
        propertyId: query.propertyId || undefined,
        isActive: true,
      },
      include: {
        property: { select: { id: true, name: true, code: true } },
        floor: { select: { id: true, floorNumber: true, floorLabel: true } },
        chargeType: { select: { id: true, code: true, name: true, category: true } },
        mainMeter: { select: { id: true, meterNo: true, meterType: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async generateNextLightingMeterNo(companyId: string, propertyId: string): Promise<string> {
    const existing = await prisma.meterSetup.findMany({
      where: { companyId, propertyId },
      select: { meterNo: true },
    });
    let maxNum = 0;
    for (const m of existing) {
      const match = /^LT-(\d+)$/i.exec((m.meterNo || '').trim());
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
    return `LT-${String(maxNum + 1).padStart(4, '0')}`;
  }

  async create(companyId: string, dto: Record<string, unknown>) {
    const isLighting = dto.meterType === 'lighting';
    const propertyId = dto.propertyId as string;
    const rawMeterNo = String(dto.meterNo ?? '').trim();
    const meterNo = isLighting
      ? (rawMeterNo || await this.generateNextLightingMeterNo(companyId, propertyId))
      : rawMeterNo;
    if (!meterNo) {
      throw AppError.badRequest('Meter number is required');
    }
    if (isLighting) {
      const dup = await prisma.meterSetup.findFirst({
        where: {
          companyId,
          propertyId,
          meterNo: { equals: meterNo, mode: 'insensitive' },
          isActive: true,
        },
        select: { id: true },
      });
      if (dup) {
        throw new AppError(409, 'METER_NO_EXISTS', `Meter No. "${meterNo}" already exists for this property`);
      }
    }

    return prisma.meterSetup.create({
      data: {
        companyId,
        propertyId: dto.propertyId as string,
        floorId: (dto.floorId as string) ?? null,
        meterType: dto.meterType as string,
        meterNo,
        mainMeterId: dto.meterType === 'sub_meter' ? (dto.mainMeterId as string) : null,
        horsePower: (dto.horsePower as number) ?? null,
        unitLostPct: (dto.unitLostPct as number) ?? null,
        category: dto.category as string,
        chargeTypeId: (dto.chargeTypeId as string) ?? null,
        factor: (dto.factor as number) ?? null,
        maintenanceFee: (dto.maintenanceFee as number) ?? null,
        usageType: isLighting ? 'tenant_used' : ((dto.usageType as string) ?? null),
        rate: (dto.rate as number) ?? null,
        calculationType: isLighting ? 'per_unit' : ((dto.calculationType as string) ?? 'per_unit'),
      },
      include: {
        property: { select: { id: true, name: true, code: true } },
        floor: { select: { id: true, floorNumber: true, floorLabel: true } },
        chargeType: { select: { id: true, code: true, name: true, category: true } },
        mainMeter: { select: { id: true, meterNo: true, meterType: true } },
      },
    });
  }

  async update(id: string, companyId: string, dto: Record<string, unknown>, userId: string) {
    const meter = await prisma.meterSetup.findFirst({ where: { id, companyId } });
    if (!meter) throw AppError.notFound('Meter setup');

    const nextType = (dto.meterType as string) ?? meter.meterType;
    const isLighting = nextType === 'lighting';

    const updateData: Record<string, unknown> = {};
    if (dto.propertyId !== undefined) updateData.propertyId = dto.propertyId;
    if (dto.floorId !== undefined) updateData.floorId = dto.floorId || null;
    if (dto.meterType !== undefined) updateData.meterType = dto.meterType;
    const targetPropertyId = (dto.propertyId as string) ?? meter.propertyId;
    let renamedLightingFrom: string | null = null;
    let renamedLightingTo: string | null = null;
    if (isLighting) {
      const providedNo = dto.meterNo !== undefined ? String(dto.meterNo).trim() : meter.meterNo.trim();
      const nextMeterNo = providedNo || await this.generateNextLightingMeterNo(companyId, targetPropertyId);
      const dup = await prisma.meterSetup.findFirst({
        where: {
          companyId,
          propertyId: targetPropertyId,
          meterNo: { equals: nextMeterNo, mode: 'insensitive' },
          isActive: true,
          id: { not: id },
        },
        select: { id: true },
      });
      if (dup) {
        throw new AppError(409, 'METER_NO_EXISTS', `Meter No. "${nextMeterNo}" already exists for this property`);
      }
      if (meter.meterNo.trim() && meter.meterNo.trim().toLowerCase() !== nextMeterNo.toLowerCase()) {
        renamedLightingFrom = meter.meterNo.trim();
        renamedLightingTo = nextMeterNo;
      }
      updateData.meterNo = nextMeterNo;
      updateData.mainMeterId = null;
      updateData.usageType = 'tenant_used';
      updateData.calculationType = 'per_unit';
    } else {
      const nextMeterNo = dto.meterNo !== undefined ? String(dto.meterNo).trim() : meter.meterNo.trim();
      if (!nextMeterNo) {
        throw AppError.badRequest('Meter number is required');
      }
      if (dto.meterNo !== undefined) updateData.meterNo = nextMeterNo;
      if (dto.mainMeterId !== undefined || dto.meterType !== undefined) {
        updateData.mainMeterId = nextType === 'sub_meter' ? ((dto.mainMeterId as string) ?? meter.mainMeterId) : null;
      }
      if (dto.usageType !== undefined) updateData.usageType = dto.usageType;
      if (dto.calculationType !== undefined) updateData.calculationType = dto.calculationType;
    }
    if (dto.horsePower !== undefined) updateData.horsePower = dto.horsePower;
    if (dto.unitLostPct !== undefined) updateData.unitLostPct = dto.unitLostPct;
    if (dto.category !== undefined) updateData.category = dto.category;
    if (dto.chargeTypeId !== undefined) updateData.chargeTypeId = dto.chargeTypeId || null;
    if (dto.factor !== undefined) updateData.factor = dto.factor;
    if (dto.maintenanceFee !== undefined) updateData.maintenanceFee = dto.maintenanceFee;
    if (dto.rate !== undefined) updateData.rate = dto.rate;
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

    const updated = await prisma.meterSetup.update({
      where: { id },
      data: updateData,
      include: {
        property: { select: { id: true, name: true, code: true } },
        floor: { select: { id: true, floorNumber: true, floorLabel: true } },
        chargeType: { select: { id: true, code: true, name: true, category: true } },
        mainMeter: { select: { id: true, meterNo: true, meterType: true } },
      },
    });

    // If a Lighting Meter No was renamed (e.g. LT-0001 -> LT-0099), keep linked unit meters in sync
    if (renamedLightingFrom && renamedLightingTo) {
      const linkedMeters = await prisma.utilityMeter.findMany({
        where: {
          propertyId: updated.propertyId,
          OR: [
            { meterSerialNo: { equals: renamedLightingFrom, mode: 'insensitive' } },
            { meterSerialNo: { startsWith: `${renamedLightingFrom}::`, mode: 'insensitive' } },
          ],
        },
        select: { id: true, meterSerialNo: true },
      });
      for (const lm of linkedMeters) {
        const suffixIdx = lm.meterSerialNo.indexOf('::');
        const nextSerial = suffixIdx >= 0
          ? `${renamedLightingTo}${lm.meterSerialNo.slice(suffixIdx)}`
          : renamedLightingTo;
        await prisma.utilityMeter.update({
          where: { id: lm.id },
          data: { meterSerialNo: nextSerial },
        }).catch(() => {});
      }
    }

    // Record history whenever rate is explicitly included in the payload
    if (dto.rate !== undefined) {
      await prisma.meterSetupHistory.create({
        data: {
          companyId,
          meterSetupId: id,
          oldRate: meter.rate ?? null,
          newRate: dto.rate != null ? (dto.rate as number) : null,
          action: 'update',
          changedBy: userId,
        },
      });
    }

    // Sync updated Lighting Meter rate / watt / chargeType / code to all linked units' Lighting Meter schedules
    if (
      updated.meterType === 'lighting' &&
      updated.isActive &&
      (dto.rate !== undefined ||
        dto.maintenanceFee !== undefined ||
        dto.chargeTypeId !== undefined ||
        dto.meterNo !== undefined ||
        dto.meterType !== undefined)
    ) {
      const targetNo = updated.meterNo.trim();
      if (targetNo) {
        const linkedUnitMeters = await prisma.utilityMeter.findMany({
          where: {
            propertyId: updated.propertyId,
            isActive: true,
            meterType: 'lighting',
            unit: { deletedAt: null },
            OR: [
              { meterSerialNo: { equals: targetNo, mode: 'insensitive' } },
              { meterSerialNo: { startsWith: `${targetNo}::`, mode: 'insensitive' } },
            ],
          },
          select: { unitId: true, meterType: true, meterSerialNo: true },
        });
        for (const lm of linkedUnitMeters) {
          await metersService
            .syncLightingMeterToLeaseSchedules(
              lm.unitId,
              updated.propertyId,
              companyId,
              lm.meterType,
              lm.meterSerialNo,
              userId,
              renamedLightingFrom,
            )
            .catch((err) =>
              logger.warn(`Lighting meter setup schedule sync warning (unit ${lm.unitId}): ${err?.message || err}`),
            );
        }
      }
    }

    return updated;
  }

  async delete(id: string, companyId: string, userId: string) {
    const meter = await prisma.meterSetup.findFirst({ where: { id, companyId } });
    if (!meter) throw AppError.notFound('Meter setup');

    // Block delete if any unit has this meter assigned (matched by meterNo + propertyId).
    // Lighting setups have no meterNo so skip the serial-based lookup for empty values.
    const trimmedNo = meter.meterNo.trim();
    if (trimmedNo) {
      const unitCount = await prisma.utilityMeter.count({
        where: {
          propertyId: meter.propertyId,
          isActive: true,
          unit: { deletedAt: null },
          OR: [
            { meterSerialNo: { equals: trimmedNo, mode: 'insensitive' } },
            { meterSerialNo: { startsWith: `${trimmedNo}::`, mode: 'insensitive' } },
          ],
        },
      });
      if (unitCount > 0) {
        throw new AppError(
          409,
          'METER_IN_USE',
          `Cannot delete meter "${trimmedNo}" — it is assigned to ${unitCount} unit${unitCount > 1 ? 's' : ''}. Remove it from units first.`,
        );
      }
    }

    await prisma.meterSetup.update({ where: { id }, data: { isActive: false } });

    // Record delete history
    await prisma.meterSetupHistory.create({
      data: {
        companyId,
        meterSetupId: id,
        oldRate: meter.rate ?? null,
        newRate: null,
        action: 'delete',
        changedBy: userId,
      },
    });
  }

  async getHistory(meterSetupId: string, companyId: string) {
    return prisma.meterSetupHistory.findMany({
      where: { meterSetupId, companyId },
      include: {
        changedByUser: {
          select: {
            id: true,
            email: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { changedAt: 'desc' },
      take: 100,
    });
  }
}

export const meterSetupService = new MeterSetupService();
