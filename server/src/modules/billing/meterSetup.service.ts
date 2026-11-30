import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';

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

  async create(companyId: string, dto: Record<string, unknown>) {
    const isLighting = dto.meterType === 'lighting';
    const meterNo = isLighting ? '' : String(dto.meterNo ?? '').trim();
    if (!isLighting && !meterNo) {
      throw AppError.badRequest('Meter number is required');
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
    if (isLighting) {
      updateData.meterNo = '';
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
          meterSerialNo: { equals: trimmedNo, mode: 'insensitive' },
          propertyId: meter.propertyId,
          isActive: true,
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
