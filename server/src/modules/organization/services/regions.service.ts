import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { stripServerKeys } from '../../../common/http/dtoSanitizer';

export class RegionsService {
  async findAll(companyId: string) {
    return prisma.region.findMany({
      where: { companyId },
      include: {
        manager: { include: { profile: { select: { firstName: true, lastName: true } } } },
        _count: { select: { regionProperties: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  /** Ensure the region belongs to the caller's company; 404 otherwise. */
  private async assertRegion(regionId: string, companyId: string) {
    const region = await prisma.region.findFirst({ where: { id: regionId, companyId }, select: { id: true } });
    if (!region) throw AppError.notFound('Region');
    return region;
  }

  async create(dto: {
    name: string; code?: string; description?: string; managerId?: string;
  }, companyId: string) {
    const data = stripServerKeys(dto as Record<string, unknown>) as typeof dto;
    return prisma.region.create({ data: { ...data, companyId } });
  }

  async update(regionId: string, dto: Record<string, unknown>, companyId: string) {
    await this.assertRegion(regionId, companyId);
    return prisma.region.update({ where: { id: regionId }, data: stripServerKeys(dto) });
  }

  async delete(regionId: string, companyId: string) {
    await this.assertRegion(regionId, companyId);
    await prisma.regionProperty.deleteMany({ where: { regionId } });
    await prisma.region.delete({ where: { id: regionId } });
  }

  /** Add property to region */
  async addProperty(regionId: string, propertyId: string, companyId: string) {
    await this.assertRegion(regionId, companyId);
    if (typeof propertyId !== 'string' || !propertyId) throw AppError.badRequest('propertyId is required');
    const property = await prisma.property.findFirst({
      where: { id: propertyId, companyId, deletedAt: null },
      select: { id: true },
    });
    if (!property) throw AppError.notFound('Property');
    await prisma.regionProperty.upsert({
      where: { regionId_propertyId: { regionId, propertyId } },
      create: { regionId, propertyId },
      update: {},
    });
  }

  /** Remove property from region */
  async removeProperty(regionId: string, propertyId: string, companyId: string) {
    await this.assertRegion(regionId, companyId);
    await prisma.regionProperty.deleteMany({ where: { regionId, propertyId } });
  }

  /** Get properties in a region */
  async getProperties(regionId: string, companyId: string) {
    await this.assertRegion(regionId, companyId);
    const rps = await prisma.regionProperty.findMany({
      where: { regionId, property: { companyId } },
      include: {
        property: {
          select: { id: true, name: true, code: true, propertyType: true, city: true, status: true },
        },
      },
    });
    return rps.map((rp) => rp.property);
  }
}

export const regionsService = new RegionsService();
