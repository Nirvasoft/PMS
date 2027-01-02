import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { stripServerKeys } from '../../../common/http/dtoSanitizer';

export class BusinessUnitsService {
  async findAll(companyId: string) {
    return prisma.businessUnit.findMany({
      where: { companyId },
      include: {
        branch: { select: { id: true, name: true } },
        manager: { include: { profile: { select: { firstName: true, lastName: true } } } },
        _count: { select: { properties: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  /** A business unit may only reference a branch of the same company. */
  private async assertBranch(branchId: unknown, companyId: string) {
    if (branchId === undefined || branchId === null || branchId === '') return;
    const branch = await prisma.branch.findFirst({ where: { id: String(branchId), companyId }, select: { id: true } });
    if (!branch) throw AppError.notFound('Branch');
  }

  async create(dto: {
    name: string; code?: string; branchId?: string; managerId?: string;
  }, companyId: string) {
    const data = stripServerKeys(dto as Record<string, unknown>) as typeof dto;
    await this.assertBranch(data.branchId, companyId);
    return prisma.businessUnit.create({ data: { ...data, companyId } });
  }

  async update(id: string, dto: Record<string, unknown>, companyId: string) {
    const existing = await prisma.businessUnit.findFirst({ where: { id, companyId }, select: { id: true } });
    if (!existing) throw AppError.notFound('Business Unit');
    const data = stripServerKeys(dto);
    await this.assertBranch(data.branchId, companyId);
    return prisma.businessUnit.update({ where: { id: existing.id }, data });
  }

  async delete(id: string, companyId: string) {
    const bu = await prisma.businessUnit.findFirst({
      where: { id, companyId },
      include: { _count: { select: { properties: true } } },
    });
    if (!bu) throw AppError.notFound('Business Unit');
    if (bu._count.properties > 0) {
      throw AppError.conflict('Cannot delete business unit with assigned properties.');
    }
    await prisma.businessUnit.delete({ where: { id: bu.id } });
  }
}

export const businessUnitsService = new BusinessUnitsService();
