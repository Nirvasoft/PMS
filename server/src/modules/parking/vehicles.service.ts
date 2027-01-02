import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { stripServerKeys } from '../../common/http/dtoSanitizer';

export class VehiclesService {
  async findAll(
    companyId: string,
    query: {
      propertyId?: string;
      tenantId?: string;
      search?: string;
      vehicleType?: string;
      status?: string;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
      page?: number;
      limit?: number;
    },
  ) {
    const { propertyId, tenantId, search, vehicleType, status, sortBy, sortOrder, page = 1, limit = 20 } = query;
    const andConditions: Record<string, unknown>[] = [
      { companyId },
      { tenant: { deletedAt: null } },
    ];

    if (propertyId) {
      andConditions.push({
        tenant: {
          OR: [
            { propertyId },
            { leases: { some: { propertyId, deletedAt: null } } },
          ],
        },
      });
    }
    if (tenantId) andConditions.push({ tenantId });
    if (vehicleType) andConditions.push({ vehicleType });
    if (status === 'active') andConditions.push({ isActive: true });
    if (status === 'inactive') andConditions.push({ isActive: false });
    if (search?.trim()) {
      const q = search.trim();
      andConditions.push({
        OR: [
          { plateNumber: { contains: q, mode: 'insensitive' } },
          { make: { contains: q, mode: 'insensitive' } },
          { model: { contains: q, mode: 'insensitive' } },
          { color: { contains: q, mode: 'insensitive' } },
          { rfidTagNo: { contains: q, mode: 'insensitive' } },
          { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
          { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
          { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const where = { AND: andConditions };
    const dir = sortOrder === 'desc' ? 'desc' : 'asc';
    const orderBy: any = (() => {
      switch (sortBy) {
        case 'plate':
          return { plateNumber: dir };
        case 'tenant':
          return [{ tenant: { companyName: dir } }, { tenant: { firstName: dir } }, { tenant: { lastName: dir } }];
        case 'type':
          return { vehicleType: dir };
        case 'makeModel':
          return [{ make: dir }, { model: dir }];
        case 'color':
          return { color: dir };
        case 'rfid':
          return { rfidTagNo: dir };
        default:
          return [{ isActive: 'desc' }, { createdAt: 'desc' }];
      }
    })();

    const [data, total] = await Promise.all([
      prisma.tenantVehicle.findMany({
        where,
        include: {
          tenant: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              companyName: true,
              tenantType: true,
            },
          },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.tenantVehicle.count({ where }),
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findByTenant(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');

    return prisma.tenantVehicle.findMany({
      where: { tenantId, companyId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(tenantId: string, companyId: string, dto: Record<string, unknown>) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');

    return prisma.tenantVehicle.create({
      data: {
        tenantId,
        companyId,
        plateNumber: dto.plateNumber as string,
        make: (dto.make as string) || null,
        model: (dto.model as string) || null,
        color: (dto.color as string) || null,
        vehicleType: (dto.vehicleType as string) || 'car',
        rfidTagNo: (dto.rfidTagNo as string) || null,
      },
    });
  }

  async update(id: string, tenantId: string, companyId: string, dto: Record<string, unknown>) {
    const vehicle = await prisma.tenantVehicle.findFirst({ where: { id, tenantId, companyId } });
    if (!vehicle) throw AppError.notFound('Vehicle');
    const safeData = stripServerKeys(dto, ['tenantId']);
    return prisma.tenantVehicle.update({ where: { id: vehicle.id }, data: safeData as any });
  }

  async deactivate(id: string, tenantId: string, companyId: string) {
    const vehicle = await prisma.tenantVehicle.findFirst({ where: { id, tenantId, companyId } });
    if (!vehicle) throw AppError.notFound('Vehicle');
    return prisma.tenantVehicle.update({ where: { id: vehicle.id }, data: { isActive: false } });
  }
}

export const vehiclesService = new VehiclesService();
