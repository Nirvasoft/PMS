import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { stripServerKeys } from '../../../common/http/dtoSanitizer';

const PRINT_FORM_TYPE = '__lease_form_print__';

export class TemplatesService {
  async getTemplates(companyId: string) {
    return prisma.leaseTemplate.findMany({
      where: {
        companyId,
        isActive: true,
        OR: [{ propertyType: null }, { propertyType: { not: PRINT_FORM_TYPE } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getPrintFormTemplate(companyId: string, propertyId?: string | null) {
    const targetNames = propertyId
      ? [`${PRINT_FORM_TYPE}:${propertyId}`, `${PRINT_FORM_TYPE}:default`]
      : [`${PRINT_FORM_TYPE}:default`];

    const rows = await prisma.leaseTemplate.findMany({
      where: {
        companyId,
        propertyType: PRINT_FORM_TYPE,
        name: { in: targetNames },
        isActive: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    const match =
      (propertyId ? rows.find((r) => r.name === `${PRINT_FORM_TYPE}:${propertyId}`) : undefined) ||
      rows.find((r) => r.name === `${PRINT_FORM_TYPE}:default`) ||
      null;

    if (!match) return { html: null, updatedAt: null, isCustom: false, scope: propertyId ? 'property' : 'company' };
    const terms = (match.defaultTerms || {}) as Record<string, unknown>;
    return {
      id: match.id,
      html: typeof terms.html === 'string' ? terms.html : null,
      updatedAt: match.updatedAt,
      isCustom: true,
      scope: match.name.endsWith(':default') ? 'company' : 'property',
    };
  }

  async savePrintFormTemplate(
    companyId: string,
    propertyId: string | null | undefined,
    html: string,
    userId: string,
  ) {
    const cleanHtml = String(html || '').trim();
    if (!cleanHtml) throw AppError.badRequest('Template HTML cannot be empty');

    const name = propertyId ? `${PRINT_FORM_TYPE}:${propertyId}` : `${PRINT_FORM_TYPE}:default`;
    const existing = await prisma.leaseTemplate.findFirst({
      where: { companyId, propertyType: PRINT_FORM_TYPE, name },
      select: { id: true },
    });

    const saved = existing
      ? await prisma.leaseTemplate.update({
          where: { id: existing.id },
          data: { defaultTerms: { html: cleanHtml }, isActive: true },
        })
      : await prisma.leaseTemplate.create({
          data: {
            companyId,
            createdBy: userId,
            name,
            propertyType: PRINT_FORM_TYPE,
            description: 'Custom Lease Form Print Preview Template',
            defaultTerms: { html: cleanHtml },
            clauses: [],
            isActive: true,
          },
        });

    return {
      id: saved.id,
      html: cleanHtml,
      updatedAt: saved.updatedAt,
      isCustom: true,
      scope: propertyId ? 'property' : 'company',
    };
  }

  async resetPrintFormTemplate(companyId: string, propertyId?: string | null) {
    const name = propertyId ? `${PRINT_FORM_TYPE}:${propertyId}` : `${PRINT_FORM_TYPE}:default`;
    await prisma.leaseTemplate.deleteMany({
      where: { companyId, propertyType: PRINT_FORM_TYPE, name },
    });
    return { reset: true };
  }

  async createTemplate(companyId: string, dto: Record<string, unknown>, createdBy: string) {
    const safeData = stripServerKeys(dto, ['createdBy']);
    return prisma.leaseTemplate.create({ data: { ...(safeData as any), companyId, createdBy } });
  }

  async updateTemplate(id: string, companyId: string, dto: Record<string, unknown>) {
    const tmpl = await prisma.leaseTemplate.findFirst({ where: { id, companyId } });
    if (!tmpl) throw AppError.notFound('Template');

    // Explicit whitelist — prevents unknown fields from being written to the DB
    return prisma.leaseTemplate.update({
      where: { id },
      data: {
        ...(dto.name          !== undefined ? { name:          dto.name as string }          : {}),
        ...(dto.propertyType  !== undefined ? { propertyType:  dto.propertyType as string }  : {}),
        ...(dto.description   !== undefined ? { description:   dto.description as string }   : {}),
        ...(dto.defaultTerms  !== undefined ? { defaultTerms:  dto.defaultTerms as any }     : {}),
        ...(dto.clauses       !== undefined ? { clauses:       dto.clauses as any }          : {}),
        ...(dto.isActive      !== undefined ? { isActive:      dto.isActive as boolean }     : {}),
      },
    });
  }
}

export const templatesService = new TemplatesService();
