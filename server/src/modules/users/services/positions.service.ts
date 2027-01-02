import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { stripServerKeys } from '../../../common/http/dtoSanitizer';

export class PositionsService {
  async findAll(companyId: string, departmentId?: string) {
    return prisma.position.findMany({
      where: { companyId, ...(departmentId ? { departmentId } : {}) },
      include: { department: { select: { id: true, name: true } } },
      orderBy: [{ level: 'desc' }, { name: 'asc' }],
    });
  }

  private async assertDepartment(departmentId: unknown, companyId: string) {
    if (departmentId === undefined || departmentId === null || departmentId === '') return;
    const dept = await prisma.department.findFirst({ where: { id: String(departmentId), companyId }, select: { id: true } });
    if (!dept) throw AppError.notFound('Department');
  }

  async create(dto: {
    name: string; departmentId?: string; level?: number;
    canApprove?: boolean; approvalLimit?: number;
  }, companyId: string) {
    const clean = stripServerKeys(dto as Record<string, unknown>) as typeof dto;
    await this.assertDepartment(clean.departmentId, companyId);
    return prisma.position.create({
      data: { ...clean, companyId },
    });
  }

  async update(positionId: string, dto: Record<string, unknown>, companyId: string) {
    const existing = await prisma.position.findFirst({ where: { id: positionId, companyId }, select: { id: true } });
    if (!existing) throw AppError.notFound('Position');
    const clean = stripServerKeys(dto);
    await this.assertDepartment(clean.departmentId, companyId);
    return prisma.position.update({ where: { id: existing.id }, data: clean });
  }

  async delete(positionId: string, companyId: string) {
    const pos = await prisma.position.findFirst({
      where: { id: positionId, companyId },
      include: { _count: { select: { profiles: true } } },
    });
    if (!pos) throw AppError.notFound('Position');
    if (pos._count.profiles > 0) throw AppError.conflict('Cannot delete position with assigned users');
    await prisma.position.delete({ where: { id: pos.id } });
  }
}

export const positionsService = new PositionsService();
