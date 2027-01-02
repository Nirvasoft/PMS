import crypto from 'crypto';
import { prisma } from '../../common/database';
import { passwordService } from '../auth/services/password.service';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { sequenceService, parseStoredPrefix } from '../../common/sequence.service';
import {
  createTenantSchema, updateTenantSchema, createKycRequirementSchema,
  updateKycRequirementSchema, submitKycDocumentSchema, reviewKycDocumentSchema,
  blacklistTenantSchema, whitelistTenantSchema, createEmergencyContactSchema,
  updateEmergencyContactSchema, createTenantNoteSchema, updateTenantNoteSchema
} from './tenants.schema';
import { webhookTenantCreated, webhookTenantBlacklisted } from '../../common/webhookHooks';
import { isV6ErpActive } from '../integrations/v6Status.helper';
import { integrationsService } from '../integrations/integrations.service';
import { invalidateCacheByPrefix } from '../../common/redis';

// ══════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════
function displayName(t: { tenantType: string; firstName?: string | null; lastName?: string | null; companyName?: string | null }): string {
  if (t.tenantType === 'company' || t.tenantType === 'corporate') return t.companyName || 'Unnamed Company';
  return [t.firstName, t.lastName].filter(Boolean).join(' ') || 'Unnamed Tenant';
}

// KYC status auto-calculation
async function recalcKycStatus(tenantId: string): Promise<void> {
  const docs = await prisma.tenantKycDocument.findMany({
    where: { tenantId },
    include: { requirement: { select: { isRequired: true } } },
  });

  const requiredDocs = docs.filter((d) => d.requirement.isRequired);

  let kycStatus = 'pending';
  if (requiredDocs.length > 0) {
    const allApproved = requiredDocs.every((d) => d.status === 'approved');
    const anyRejected = requiredDocs.some((d) => d.status === 'rejected');
    const anySubmitted = requiredDocs.some((d) => d.status !== 'pending');

    if (allApproved) kycStatus = 'verified';
    else if (anyRejected) kycStatus = 'rejected';
    else if (anySubmitted) kycStatus = 'in_review';
    else kycStatus = 'pending';
  }

  const kycVerifiedAt = kycStatus === 'verified' ? new Date() : undefined;
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      kycStatus,
      ...(kycVerifiedAt ? { kycVerifiedAt } : {}),
    },
  });
}

// Default KYC requirements seeded for new companies
const DEFAULT_KYC_REQUIREMENTS = {
  individual: [
    { docType: 'national_id',     name: 'National ID / NRIC',         isRequired: true,  sortOrder: 0 },
    { docType: 'passport',        name: 'Passport',                   isRequired: false, sortOrder: 1 },
    { docType: 'bank_statement',  name: 'Bank Statement (3 months)',   isRequired: true,  sortOrder: 2 },
    { docType: 'proof_of_income', name: 'Proof of Income',            isRequired: true,  sortOrder: 3 },
  ],
  company: [
    { docType: 'trade_license',   name: 'Business Registration',       isRequired: true,  sortOrder: 0 },
    { docType: 'bank_statement',  name: 'Company Bank Statement',      isRequired: true,  sortOrder: 1 },
    { docType: 'gst_certificate', name: 'GST Registration Certificate',isRequired: false, sortOrder: 2 },
    { docType: 'director_id',     name: 'Director / Shareholder ID',   isRequired: true,  sortOrder: 3 },
  ],
};

// ══════════════════════════════════════════════
// TENANTS SERVICE
// ══════════════════════════════════════════════
export class TenantsService {

  // ── List ───────────────────────────────────
  async findAll(companyId: string, query: {
    search?: string; tenantType?: string; kycStatus?: string;
    isBlacklisted?: boolean; tags?: string[]; propertyId?: string;
    page?: number; limit?: number; sort?: string; order?: 'asc' | 'desc';
  }) {
    const { search, tenantType, kycStatus, isBlacklisted, tags, propertyId, page = 1, limit = 20, sort, order } = query;
    const where: Record<string, unknown> = { companyId, deletedAt: null };

    if (tenantType) where.tenantType = tenantType === 'company' ? { in: ['company', 'corporate'] } : tenantType;
    if (kycStatus)                     where.kycStatus = kycStatus;
    if (isBlacklisted !== undefined)   where.isBlacklisted = isBlacklisted;
    if (tags?.length)                  where.tags = { hasSome: tags };
    const andConditions: Record<string, unknown>[] = [];

    // Show tenants whose home property matches OR who have a lease at that property.
    // The home-property check covers newly created tenants (no leases yet).
    // The lease check covers existing tenants created before this field was added.
    if (propertyId) {
      andConditions.push({
        OR: [
          { propertyId },
          { leases: { some: { propertyId, deletedAt: null } } },
        ],
      });
    }

    const trimmedSearch = typeof search === 'string' ? search.trim() : '';
    if (trimmedSearch) {
      // Split on whitespace so multi-word queries (e.g. "First Last", extra spaces,
      // or "Name 09...") match when every token appears in any searchable field.
      const tokens = trimmedSearch.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        andConditions.push({
          OR: [
            { code:        { contains: token, mode: 'insensitive' } },
            { firstName:   { contains: token, mode: 'insensitive' } },
            { lastName:    { contains: token, mode: 'insensitive' } },
            { companyName: { contains: token, mode: 'insensitive' } },
            { email:       { contains: token, mode: 'insensitive' } },
            { mobile:      { contains: token, mode: 'insensitive' } },
            { idNumber:    { contains: token, mode: 'insensitive' } },
          ],
        });
      }
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    // Scope the "active leases" count to the selected property when one is active
    const activeLeasesWhere = { status: 'active', ...(propertyId ? { propertyId } : {}) };

    const fullSelect = {
      id: true, code: true, tenantType: true, firstName: true, lastName: true,
      companyName: true, email: true, mobile: true, kycStatus: true,
      isBlacklisted: true, avatarUrl: true, tags: true, source: true,
      idNumber: true, fatherName: true, notes: true, currency: true,
      createdAt: true,
      property: { select: { name: true } },
      _count: { select: { leases: { where: activeLeasesWhere } } },
    };

    const dir: 'asc' | 'desc' = order === 'desc' ? 'desc' : 'asc';
    if (sort === 'code' || sort === 'tenant' || sort === 'lease') {
      const sortRows = await prisma.tenant.findMany({
        where,
        select: {
          id: true,
          tenantType: true,
          firstName: true,
          lastName: true,
          companyName: true,
          ...(sort === 'lease' ? { _count: { select: { leases: { where: activeLeasesWhere } } } } : {}),
        },
      });
      const total = sortRows.length;
      const mult = dir === 'asc' ? 1 : -1;
      const compareNullable = (a: string | null | undefined, b: string | null | undefined) => {
        const av = (a ?? '').trim();
        const bv = (b ?? '').trim();
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        return av.localeCompare(bv, undefined, { sensitivity: 'base', numeric: true }) * mult;
      };
      const isComp = (t: { tenantType: string }) => t.tenantType === 'company' || t.tenantType === 'corporate';
      const displayedName = (t: { tenantType: string; lastName: string | null; companyName: string | null }) =>
        isComp(t) ? t.companyName : t.lastName;
      const displayedCode = (t: { tenantType: string; firstName: string | null }) =>
        isComp(t) ? null : t.firstName;

      sortRows.sort((a, b) => {
        if (sort === 'code') {
          const cmp = compareNullable(displayedCode(a), displayedCode(b));
          return cmp !== 0 ? cmp : compareNullable(displayedName(a), displayedName(b));
        }
        if (sort === 'tenant') {
          const cmp = compareNullable(displayedName(a), displayedName(b));
          return cmp !== 0 ? cmp : compareNullable(displayedCode(a), displayedCode(b));
        }
        const aLeases = ((a as any)._count?.leases as number | undefined) ?? 0;
        const bLeases = ((b as any)._count?.leases as number | undefined) ?? 0;
        if (aLeases !== bLeases) return (aLeases - bLeases) * mult;
        return (displayedName(a) ?? '').localeCompare(displayedName(b) ?? '', undefined, { sensitivity: 'base' });
      });

      const pageIds = sortRows.slice((page - 1) * limit, page * limit).map((r) => r.id);
      if (pageIds.length === 0) {
        return { data: [], meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
      }
      const rawRows = await prisma.tenant.findMany({
        where: { id: { in: pageIds } },
        select: fullSelect,
      });
      const byId = new Map(rawRows.map((r) => [r.id, r]));
      const ordered = pageIds.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
      const data = ordered.map((t) => {
        const { _count, property, ...rest } = t;
        return { ...rest, displayName: displayName(t as any), activeLeases: _count?.leases || 0, propertyName: property?.name ?? null };
      });
      return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
    }

    const [rawData, total] = await Promise.all([
      prisma.tenant.findMany({
        where,
        select: fullSelect,
        orderBy: [{ firstName: 'asc' }, { companyName: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.tenant.count({ where }),
    ]);

    const data = rawData.map((t) => {
      const { _count, property, ...rest } = t;
      return { ...rest, displayName: displayName(t as any), activeLeases: _count?.leases || 0, propertyName: property?.name ?? null };
    });
    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  // ── Get one ────────────────────────────────
  async findById(id: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({
      where: { id, companyId, deletedAt: null },
      include: {
        emergencyContacts: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        kycDocuments: {
          include: { requirement: true, reviewer: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } } },
          orderBy: { requirement: { sortOrder: 'asc' } },
        },
        _count: { select: { tenantNotes: true } },
      },
    });
    if (!tenant) throw AppError.notFound('Tenant');

    // KYC summary
    const kycDocs = tenant.kycDocuments;
    const kycSummary = {
      status: tenant.kycStatus,
      submitted: kycDocs.filter((d) => d.status !== 'pending').length,
      approved:  kycDocs.filter((d) => d.status === 'approved').length,
      pending:   kycDocs.filter((d) => d.status === 'pending').length,
      rejected:  kycDocs.filter((d) => d.status === 'rejected').length,
    };

    // Ensure glAccountCode is populated even if in-memory Prisma client predates the column
    let glAccountCode: string | null = (tenant as any).glAccountCode ?? null;
    if ((tenant as any).glAccountCode === undefined) {
      try {
        const rows = await prisma.$queryRawUnsafe<Array<{ glAccountCode: string | null }>>(
          `SELECT "gl_account_code" AS "glAccountCode" FROM "tenants" WHERE "id" = $1::uuid LIMIT 1`,
          id,
        );
        glAccountCode = rows[0]?.glAccountCode ?? null;
      } catch {
        glAccountCode = null;
      }
    }

    return { ...tenant, glAccountCode, displayName: displayName(tenant), kycSummary };
  }

  // ── Create ─────────────────────────────────
  async create(companyId: string, dto: Record<string, unknown>) {
    // propertyId is not part of the createTenantSchema (it's infrastructure, not user input)
    const propertyId = typeof dto.propertyId === 'string' ? dto.propertyId : undefined;

    const parsedData = createTenantSchema.parse(dto);
    const { tags = [], glAccountCode, ...rest } = parsedData;

    if (!rest.currency) throw new AppError(400, 'CURRENCY_REQUIRED', 'Currency is required');

    // Duplicate check
    const email = rest.email as string | undefined;
    const idNumber = rest.idNumber as string | undefined;
    const companyRegNo = rest.companyRegNo as string | undefined;
    const tenantType = (rest.tenantType as string) || 'individual';

    const propScope = propertyId ? { propertyId } : {};

    if (email) {
      const dup = await prisma.tenant.findFirst({ where: { companyId, ...propScope, email, deletedAt: null } });
      if (dup) throw new AppError(409, 'DUPLICATE_TENANT', 'A tenant with this email already exists', { existingId: dup.id });
    }

    if (tenantType === 'individual') {
      const firstName = typeof rest.firstName === 'string' && rest.firstName.trim() ? rest.firstName.trim() : null;
      if (firstName) {
        const dup = await prisma.tenant.findFirst({ where: { companyId, ...propScope, firstName, deletedAt: null } });
        if (dup) throw new AppError(409, 'DUPLICATE_TENANT', `Code "${firstName}" is already used by another tenant`, { existingId: dup.id });
        (rest as any).code = firstName;
      } else {
        // Check if tenant code sequence is configured in auto mode
        let seqRow = propertyId
          ? await prisma.companySequence.findUnique({
              where: { companyId_sequenceKey: { companyId, sequenceKey: `tenant:${propertyId}` } },
            })
          : null;
        if (!seqRow) {
          seqRow = await prisma.companySequence.findUnique({
            where: { companyId_sequenceKey: { companyId, sequenceKey: 'tenant' } },
          });
        }
        const parsed = parseStoredPrefix(seqRow?.prefix);
        if (parsed.mode === 'auto') {
          const generatedCode = await sequenceService.next(companyId, 'tenant', { propertyId });
          (rest as any).firstName = generatedCode;
          (rest as any).code = generatedCode;
        } else {
          throw AppError.validation('Code is required for individual tenants', 'VALIDATION_ERROR');
        }
      }
    }

    if (tenantType === 'individual' && idNumber) {
      const dup = await prisma.tenant.findFirst({ where: { companyId, ...propScope, idNumber, deletedAt: null } });
      if (dup) throw new AppError(409, 'DUPLICATE_TENANT', 'A tenant with this ID number already exists', { existingId: dup.id });
    }

    if (tenantType === 'company' && companyRegNo) {
      const dup = await prisma.tenant.findFirst({ where: { companyId, ...propScope, companyRegNo, deletedAt: null } });
      if (dup) throw new AppError(409, 'DUPLICATE_TENANT', 'A tenant with this company registration already exists', { existingId: dup.id });
    }

    // Blacklist check on email
    if (email) {
      const bl = await prisma.tenant.findFirst({ where: { companyId, email, isBlacklisted: true } });
      if (bl) throw new AppError(403, 'TENANT_BLACKLISTED', 'This email belongs to a blacklisted tenant', { tenantId: bl.id });
    }

    const tenant = await prisma.tenant.create({
      data: { companyId, tags, ...(propertyId ? { propertyId } : {}), ...rest },
    });

    if (glAccountCode !== undefined) {
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "tenants" SET "gl_account_code" = $1 WHERE "id" = $2::uuid`,
          glAccountCode || null,
          tenant.id,
        );
      } catch (err) {
        logger.warn('Failed to persist tenant gl_account_code', { err, tenantId: tenant.id });
      }
    }

    // Initialize KYC checklist
    await this.initKycChecklist(tenant.id, tenantType, companyId);

    webhookTenantCreated(tenant);

    // If V6 ERP is active, push customer master to V6 ERP (POST /mDisRepository/IntegrationAPI/createCustomerMaster)
    if (await isV6ErpActive(companyId, tenant.propertyId)) {
      integrationsService
        .pushCustomerToV6Erp(companyId, tenant.id, tenant.propertyId)
        .catch((err) =>
          logger.warn('Failed to push newly created tenant to V6 ERP', {
            err: err instanceof Error ? err.message : String(err),
            tenantId: tenant.id,
          }),
        );
    }

    await invalidateCacheByPrefix(`invoices:${companyId}:`);
    return { ...tenant, glAccountCode: glAccountCode || null, displayName: displayName(tenant) };
  }

  // ── Update ─────────────────────────────────
  async update(id: string, companyId: string, dto: Record<string, unknown>) {
    const tenant = await prisma.tenant.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');

    const parsedData = updateTenantSchema.parse(dto);
    const { tags, glAccountCode, ...rest } = parsedData;

    // Currency is locked once saved — the client disables the field once set, this is the
    // server-side backstop (mirrors units.service.ts update()).
    if (tenant.currency) delete rest.currency;

    const v6Active = await isV6ErpActive(companyId, tenant.propertyId);

    // Duplicate email check (case-insensitive, exclude self; empty email allowed)
    if (rest.email !== undefined) {
      const cleanEmail = String(rest.email || '').trim().toLowerCase();
      if (cleanEmail) {
        const dupEmail = await prisma.tenant.findFirst({
          where: {
            companyId,
            email: { equals: cleanEmail, mode: 'insensitive' },
            deletedAt: null,
            NOT: { id },
          },
          select: { id: true },
        });
        if (dupEmail) {
          throw new AppError(409, 'DUPLICATE_TENANT', 'This email is already used by another tenant.', { existingId: dupEmail.id });
        }
        (rest as any).email = cleanEmail;
      } else {
        (rest as any).email = null;
      }
    }

    // Duplicate code (firstName) check — scoped by property, exclude self
    if (tenant.tenantType === 'individual' && rest.firstName) {
      const cleanCode = (rest.firstName as string).trim();
      const dup = await prisma.tenant.findFirst({
        where: {
          companyId,
          ...(tenant.propertyId ? { propertyId: tenant.propertyId } : {}),
          firstName: cleanCode,
          deletedAt: null,
          NOT: { id },
        },
      });
      if (dup) throw new AppError(409, 'DUPLICATE_TENANT', `A tenant with code "${cleanCode}" already exists`, { existingId: dup.id });
      (rest as any).firstName = cleanCode;
      (rest as any).code = cleanCode;
    }

    const updated = await prisma.tenant.update({
      where: { id },
      data: { ...rest, ...(tags !== undefined ? { tags } : {}) },
    });

    if (glAccountCode !== undefined) {
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "tenants" SET "gl_account_code" = $1 WHERE "id" = $2::uuid`,
          glAccountCode || null,
          id,
        );
      } catch (err) {
        logger.warn('Failed to update tenant gl_account_code', { err, tenantId: id });
      }
    }

    if (v6Active) {
      integrationsService
        .pushCustomerToV6Erp(companyId, updated.id, updated.propertyId)
        .catch((err) =>
          logger.warn('Failed to push updated tenant to V6 ERP', {
            err: err instanceof Error ? err.message : String(err),
            tenantId: updated.id,
          }),
        );
    }

    await invalidateCacheByPrefix(`invoices:${companyId}:`);
    return {
      ...updated,
      glAccountCode: glAccountCode !== undefined ? (glAccountCode || null) : ((updated as any).glAccountCode ?? null),
    };
  }

  // ── Soft delete ─────────────────────────────
  async delete(id: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');

    const activeLeases = await prisma.lease.count({
      where: { tenantId: id, status: { in: ['active', 'pending_approval', 'approved'] }, deletedAt: null },
    });
    if (activeLeases > 0) {
      throw new AppError(409, 'HAS_ACTIVE_LEASES', `Cannot delete tenant with ${activeLeases} active lease(s). Terminate or transfer leases first.`);
    }

    await prisma.tenant.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await invalidateCacheByPrefix(`invoices:${companyId}:`);
  }

  // ── Lease history ──────────────────────────
  async getLeaseHistory(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');

    const leases = await prisma.lease.findMany({
      where: { tenantId, deletedAt: null },
      select: {
        id: true,
        leaseNumber: true,
        status: true,
        startDate: true,
        endDate: true,
        rentAmount: true,
        currency: true,
        billingCycle: true,
        unit: { select: { unitNumber: true } },
        property: { select: { name: true } },
      },
      orderBy: { startDate: 'desc' },
    });

    return leases.map((l) => ({
      id: l.id,
      leaseNumber: l.leaseNumber,
      unitNumber: l.unit.unitNumber,
      propertyName: l.property.name,
      startDate: l.startDate,
      endDate: l.endDate,
      rentAmount: Number(l.rentAmount),
      currency: l.currency,
      billingCycle: l.billingCycle,
      status: l.status,
    }));
  }

  // ── Merge tenants ──────────────────────────
  async merge(primaryId: string, duplicateId: string, companyId: string, mergedBy: string, confirmActiveLeasesTransfer = false) {
    const [primary, duplicate] = await Promise.all([
      prisma.tenant.findFirst({ where: { id: primaryId, companyId, deletedAt: null } }),
      prisma.tenant.findFirst({ where: { id: duplicateId, companyId, deletedAt: null } }),
    ]);
    if (!primary)   throw AppError.notFound('Primary tenant');
    if (!duplicate) throw AppError.notFound('Duplicate tenant');
    if (primaryId === duplicateId) throw new AppError(400, 'SAME_TENANT', 'Cannot merge a tenant with itself');

    const activeLeases = await prisma.lease.count({
      where: { tenantId: duplicateId, status: 'active' }
    });

    if (activeLeases > 0 && !confirmActiveLeasesTransfer) {
      throw new AppError(400, 'HAS_ACTIVE_LEASES', 'Duplicate tenant has active leases. Please confirm transfer to proceed.');
    }

    await prisma.$transaction(async (tx) => {
      // Migrate related data
      await tx.tenantKycDocument.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.tenantEmergencyContact.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.tenantBlacklistLog.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.tenantNote.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.lease.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.invoice.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.billingSchedule.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });
      await tx.receipt.updateMany({ where: { tenantId: duplicateId }, data: { tenantId: primaryId } });

      // Soft-delete duplicate
      await tx.tenant.update({
        where: { id: duplicateId },
        data: { deletedAt: new Date(), isActive: false, notes: `Merged into ${primaryId} on ${new Date().toISOString()} by ${mergedBy}` },
      });
    });

    await invalidateCacheByPrefix(`invoices:${companyId}:`);
    return { mergedInto: primaryId, message: 'Tenant records merged successfully.' };
  }

  // ── KYC checklist init ──────────────────────
  private async initKycChecklist(tenantId: string, tenantType: string, companyId: string) {
    let requirements = await prisma.kycRequirement.findMany({
      where: { companyId, tenantType, isActive: true },
    });

    // If company has no custom requirements, seed defaults
    if (requirements.length === 0) {
      const defaults = DEFAULT_KYC_REQUIREMENTS[tenantType as 'individual' | 'company'] || DEFAULT_KYC_REQUIREMENTS.individual;
      requirements = await Promise.all(defaults.map((d) =>
        prisma.kycRequirement.create({ data: { companyId, tenantType, ...d } })
      ));
    }

    await prisma.tenantKycDocument.createMany({
      data: requirements.map((r) => ({
        tenantId, requirementId: r.id, docType: r.docType, status: 'pending',
      })),
      skipDuplicates: true,
    });
  }
}

// ══════════════════════════════════════════════
// KYC SERVICE
// ══════════════════════════════════════════════
export class KycService {

  async getKyc(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: tenantId, companyId, deletedAt: null },
      select: { kycStatus: true, kycVerifiedAt: true, kycExpiryDate: true },
    });
    if (!tenant) throw AppError.notFound('Tenant');

    const documents = await prisma.tenantKycDocument.findMany({
      where: { tenantId },
      include: {
        requirement: true,
        reviewer: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { requirement: { sortOrder: 'asc' } },
    });

    return {
      status: tenant.kycStatus,
      verifiedAt: tenant.kycVerifiedAt,
      expiryDate: tenant.kycExpiryDate,
      documents: documents.map((d) => ({
        ...d,
        name: d.requirement.name,
        isRequired: d.requirement.isRequired,
      })),
    };
  }

  async submitDocument(tenantId: string, companyId: string, dto: { requirementId: string; documentId: string }) {
    const parsedDto = submitKycDocumentSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');

    const req = await prisma.kycRequirement.findFirst({ where: { id: parsedDto.requirementId, companyId } });
    if (!req) throw AppError.notFound('KYC Requirement');

    const doc = await prisma.document.findFirst({
      where: { id: parsedDto.documentId, companyId, status: { not: 'deleted' } },
      select: { id: true, entityType: true, entityId: true },
    });
    if (!doc) throw AppError.notFound('Document');
    if (doc.entityType === 'tenant' && doc.entityId && doc.entityId !== tenantId) {
      throw AppError.forbidden('Document does not belong to this tenant');
    }

    const existing = await prisma.tenantKycDocument.findFirst({ where: { tenantId, requirementId: parsedDto.requirementId } });

    if (existing) {
      return prisma.tenantKycDocument.update({
        where: { id: existing.id },
        data: { documentId: parsedDto.documentId, status: 'pending', submittedAt: new Date(), reviewedBy: null, reviewedAt: null, rejectionReason: null },
      });
    } else {
      return prisma.tenantKycDocument.create({
        data: { tenantId, requirementId: parsedDto.requirementId, documentId: parsedDto.documentId, docType: req.docType, status: 'pending' },
      });
    }
  }

  async reviewDocument(tenantId: string, kycDocId: string, dto: { decision: string; rejectionReason?: string }, reviewedBy: string) {
    const parsedDto = reviewKycDocumentSchema.parse(dto);
    const doc = await prisma.tenantKycDocument.findFirst({ where: { id: kycDocId, tenantId } });
    if (!doc) throw AppError.notFound('KYC document');

    await prisma.tenantKycDocument.update({
      where: { id: kycDocId },
      data: {
        status: parsedDto.decision === 'approved' ? 'approved' : 'rejected',
        reviewedBy,
        reviewedAt: new Date(),
        rejectionReason: parsedDto.decision === 'rejected' ? (parsedDto.rejectionReason || null) : null,
      },
    });

    await recalcKycStatus(tenantId);
    return prisma.tenantKycDocument.findUniqueOrThrow({ where: { id: kycDocId } });
  }

  // KYC Requirements CRUD
  async getRequirements(companyId: string, tenantType?: string) {
    return prisma.kycRequirement.findMany({
      where: { companyId, ...(tenantType ? { tenantType } : {}), isActive: true },
      orderBy: [{ tenantType: 'asc' }, { sortOrder: 'asc' }],
    });
  }

  async createRequirement(companyId: string, dto: Record<string, unknown>) {
    const parsedDto = createKycRequirementSchema.parse(dto);
    return prisma.kycRequirement.create({ data: { companyId, ...parsedDto } });
  }

  async updateRequirement(id: string, companyId: string, dto: Record<string, unknown>) {
    const req = await prisma.kycRequirement.findFirst({ where: { id, companyId } });
    if (!req) throw AppError.notFound('KYC requirement');

    const parsedDto = updateKycRequirementSchema.parse(dto);
    return prisma.kycRequirement.update({ where: { id }, data: parsedDto });
  }

  async deleteRequirement(id: string, companyId: string) {
    const req = await prisma.kycRequirement.findFirst({ where: { id, companyId } });
    if (!req) throw AppError.notFound('KYC Requirement');
    await prisma.kycRequirement.update({ where: { id }, data: { isActive: false } });
  }
}

// ══════════════════════════════════════════════
// BLACKLIST SERVICE
// ══════════════════════════════════════════════
export class BlacklistService {

  async blacklist(tenantId: string, companyId: string, dto: { reason: string; scope?: string; propertyId?: string; notes?: string }, actionedBy: string) {
    const parsedDto = blacklistTenantSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');
    if (tenant.isBlacklisted) throw new AppError(409, 'ALREADY_BLACKLISTED', 'Tenant is already blacklisted');

    await prisma.$transaction([
      prisma.tenant.update({
        where: { id: tenantId },
        data: { isBlacklisted: true, blacklistedAt: new Date(), blacklistedBy: actionedBy },
      }),
      prisma.tenantBlacklistLog.create({
        data: {
          tenantId, companyId, action: 'blacklist',
          reason: parsedDto.reason, scope: parsedDto.scope || 'company',
          propertyId: parsedDto.propertyId || null,
          notes: parsedDto.notes || null, actionedBy,
        },
      }),
    ]);

    logger.info(`Tenant ${tenantId} blacklisted by ${actionedBy}`);
    webhookTenantBlacklisted(tenantId, parsedDto.reason, companyId);
  }

  async whitelist(tenantId: string, companyId: string, dto: { reason: string; notes?: string }, actionedBy: string) {
    const parsedDto = whitelistTenantSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId, deletedAt: null } });
    if (!tenant) throw AppError.notFound('Tenant');
    if (!tenant.isBlacklisted) throw new AppError(409, 'NOT_BLACKLISTED', 'Tenant is not blacklisted');

    await prisma.$transaction([
      prisma.tenant.update({
        where: { id: tenantId },
        data: { isBlacklisted: false, blacklistedAt: null, blacklistedBy: null },
      }),
      prisma.tenantBlacklistLog.create({
        data: {
          tenantId, companyId, action: 'whitelist',
          reason: parsedDto.reason, scope: 'company',
          notes: parsedDto.notes || null, actionedBy,
        },
      }),
    ]);
  }

  async getBlacklistHistory(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');
    return prisma.tenantBlacklistLog.findMany({
      where: { tenantId },
      include: { actionedByUser: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } } },
      orderBy: { actionedAt: 'desc' },
    });
  }

  async getBlacklisted(companyId: string, page = 1, limit = 20) {
    const where = { companyId, isBlacklisted: true, deletedAt: null };
    const [data, total] = await Promise.all([
      prisma.tenant.findMany({
        where,
        select: {
          id: true, tenantType: true, firstName: true, lastName: true,
          companyName: true, email: true, mobile: true, blacklistedAt: true, avatarUrl: true,
        },
        orderBy: { blacklistedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.tenant.count({ where }),
    ]);
    return { data: data.map((t) => ({ ...t, displayName: displayName(t) })), meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }
}

// ══════════════════════════════════════════════
// EMERGENCY CONTACTS SERVICE
// ══════════════════════════════════════════════
export class EmergencyContactsService {
  async findAll(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');
    return prisma.tenantEmergencyContact.findMany({
      where: { tenantId },
      orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
    });
  }

  async create(tenantId: string, companyId: string, dto: Record<string, unknown>) {
    const parsedDto = createEmergencyContactSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');
    if (parsedDto.isPrimary) {
      await prisma.tenantEmergencyContact.updateMany({ where: { tenantId, isPrimary: true }, data: { isPrimary: false } });
    }
    return prisma.tenantEmergencyContact.create({ data: { tenantId, ...parsedDto } });
  }

  async update(tenantId: string, contactId: string, companyId: string, dto: Record<string, unknown>) {
    const parsedDto = updateEmergencyContactSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId }, select: { id: true } });
    if (!tenant) throw AppError.notFound('Tenant');
    const contact = await prisma.tenantEmergencyContact.findFirst({ where: { id: contactId, tenantId } });
    if (!contact) throw AppError.notFound('Emergency Contact');
    if (parsedDto.isPrimary) {
      await prisma.tenantEmergencyContact.updateMany({ where: { tenantId, isPrimary: true, id: { not: contactId } }, data: { isPrimary: false } });
    }
    return prisma.tenantEmergencyContact.update({ where: { id: contactId }, data: parsedDto });
  }

  async delete(tenantId: string, contactId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId }, select: { id: true } });
    if (!tenant) throw AppError.notFound('Tenant');
    const contact = await prisma.tenantEmergencyContact.findFirst({ where: { id: contactId, tenantId } });
    if (!contact) throw AppError.notFound('Emergency Contact');
    await prisma.tenantEmergencyContact.delete({ where: { id: contactId } });
  }
}

// ══════════════════════════════════════════════
// NOTES SERVICE
// ══════════════════════════════════════════════
export class TenantNotesService {
  async findAll(tenantId: string, companyId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');
    return prisma.tenantNote.findMany({
      where: { tenantId },
      include: { author: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } } },
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async create(tenantId: string, companyId: string, dto: { content: string; isPinned?: boolean }, createdBy: string) {
    const parsedDto = createTenantNoteSchema.parse(dto);
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw AppError.notFound('Tenant');
    return prisma.tenantNote.create({
      data: { tenantId, content: parsedDto.content, isPinned: parsedDto.isPinned ?? false, createdBy },
    });
  }

  async update(tenantId: string, noteId: string, dto: { content?: string; isPinned?: boolean }, userId: string) {
    const parsedDto = updateTenantNoteSchema.parse(dto);
    const note = await prisma.tenantNote.findFirst({ where: { id: noteId, tenantId } });
    if (!note) throw AppError.notFound('Note');
    if (note.createdBy !== userId) throw new AppError(403, 'FORBIDDEN', 'You can only edit your own notes');
    return prisma.tenantNote.update({ where: { id: noteId }, data: parsedDto });
  }

  async delete(tenantId: string, noteId: string, userId: string) {
    const note = await prisma.tenantNote.findFirst({ where: { id: noteId, tenantId } });
    if (!note) throw AppError.notFound('Note');
    if (note.createdBy !== userId) throw new AppError(403, 'FORBIDDEN', 'You can only delete your own notes');
    await prisma.tenantNote.delete({ where: { id: noteId } });
  }
}

// ══════════════════════════════════════════════
// TENANT PORTAL ACCESS
// ══════════════════════════════════════════════
function generatePortalPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const special = '@#$!%*';
  const all = upper + lower + digits + special;
  const pick = (chars: string) => chars[crypto.randomInt(chars.length)];
  const raw = [pick(upper), pick(lower), pick(digits), pick(special)];
  for (let i = 0; i < 8; i++) raw.push(pick(all));
  return raw.sort(() => crypto.randomInt(3) - 1).join('');
}

export class TenantPortalAccessService {
  async getStatus(tenantId: string, companyId: string) {
    const [tenant, company, resident, activeLease] = await Promise.all([
      prisma.tenant.findFirst({
        where: { id: tenantId, companyId, deletedAt: null },
        select: {
          id: true,
          tenantType: true,
          firstName: true,
          lastName: true,
          companyName: true,
          email: true,
          contactPersonEmail: true,
          mobile: true,
          phone: true,
        },
      }),
      prisma.company.findUnique({
        where: { id: companyId },
        select: { code: true, name: true },
      }),
      prisma.resident.findFirst({
        where: { companyId, tenantId, isActive: true, hasPortalAccess: true, userId: { not: null } },
        include: {
          user: { select: { id: true, email: true, isActive: true, lastLoginAt: true } },
          unit: { select: { id: true, unitNumber: true } },
          property: { select: { id: true, name: true } },
          lease: { select: { id: true, leaseNumber: true, status: true } },
        },
      }),
      prisma.lease.findFirst({
        where: { companyId, tenantId, status: { in: ['active', 'pending_approval', 'draft'] } },
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
        include: {
          unit: { select: { id: true, unitNumber: true } },
          property: { select: { id: true, name: true } },
        },
      }),
    ]);

    if (!tenant) throw AppError.notFound('Tenant');

    return {
      enabled: Boolean(resident?.user && resident.user.isActive),
      email: resident?.user?.email || tenant.email || tenant.contactPersonEmail || '',
      companyCode: company?.code || '',
      lastLoginAt: resident?.user?.lastLoginAt ? resident.user.lastLoginAt.toISOString() : null,
      residentId: resident?.id || null,
      userId: resident?.userId || null,
      unitNumber: resident?.unit?.unitNumber || activeLease?.unit?.unitNumber || null,
      propertyName: resident?.property?.name || activeLease?.property?.name || null,
      leaseNumber: resident?.lease?.leaseNumber || activeLease?.leaseNumber || null,
      hasEligibleLease: Boolean(activeLease || resident?.unitId),
    };
  }

  async enable(
    tenantId: string,
    companyId: string,
    actorUserId: string,
    dto: { email?: string; password?: string },
  ) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: tenantId, companyId, deletedAt: null },
      select: {
        id: true,
        tenantType: true,
        firstName: true,
        lastName: true,
        companyName: true,
        email: true,
        contactPersonEmail: true,
        mobile: true,
        phone: true,
      },
    });
    if (!tenant) throw AppError.notFound('Tenant');

    const lease = await prisma.lease.findFirst({
      where: { companyId, tenantId, status: { in: ['active', 'pending_approval', 'draft'] } },
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
      include: {
        unit: { select: { id: true, unitNumber: true } },
        property: { select: { id: true, name: true } },
      },
    });
    if (!lease || !lease.unitId || !lease.propertyId) {
      throw new AppError(
        400,
        'NO_ACTIVE_LEASE',
        'Tenant must have an active lease and unit before enabling Tenant Portal access.',
      );
    }

    const email = String(dto.email || tenant.email || tenant.contactPersonEmail || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new AppError(400, 'INVALID_EMAIL', 'A valid email address is required for Tenant Portal login.');
    }

    // Reject duplicate email already used by another tenant in this company
    const dupTenantEmail = await prisma.tenant.findFirst({
      where: {
        companyId,
        email: { equals: email, mode: 'insensitive' },
        deletedAt: null,
        NOT: { id: tenant.id },
      },
      select: { id: true },
    });
    if (dupTenantEmail) {
      throw new AppError(409, 'DUPLICATE_EMAIL', 'This email is already used by another tenant. Please use a unique email.');
    }

    let user = await prisma.user.findFirst({
      where: { companyId, email: { equals: email, mode: 'insensitive' }, deletedAt: null },
      select: {
        id: true,
        email: true,
        isActive: true,
        userRoles: { include: { role: { select: { name: true } } } },
      },
    });

    if (user) {
      // Block if this user account belongs to a staff/admin role
      const hasStaffRole = user.userRoles.some(
        (ur) => !['tenant', 'resident'].includes(ur.role.name.trim().toLowerCase()),
      );
      if (hasStaffRole) {
        throw new AppError(409, 'DUPLICATE_EMAIL', 'This email belongs to a staff/admin account and cannot be used for Tenant Portal.');
      }

      // Block if this user account is already linked to a different tenant's resident record
      const linkedOtherResident = await prisma.resident.findFirst({
        where: { companyId, userId: user.id, tenantId: { not: tenant.id } },
        select: { id: true },
      });
      if (linkedOtherResident) {
        throw new AppError(409, 'DUPLICATE_EMAIL', 'This email is already linked to another tenant\'s Portal account.');
      }
    }

    // If tenant doesn't have an email in Contact Details yet, save this email to Contact Details
    if (!tenant.email?.trim()) {
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { email },
      });
    }

    const rawPassword = typeof dto.password === 'string' && dto.password.trim() ? dto.password.trim() : '';
    if (rawPassword && rawPassword.length < 8) {
      throw new AppError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters long.');
    }

    // Find or create the 'Tenant' role for this company
    let tenantRole = await prisma.role.findFirst({
      where: { companyId, name: { in: ['Tenant', 'Resident'] }, isActive: true },
    });
    if (!tenantRole) {
      tenantRole = await prisma.role.create({
        data: {
          companyId,
          name: 'Tenant',
          description: 'Tenant Portal self-service access',
          isSystem: true,
          isActive: true,
          createdBy: actorUserId,
        },
      });
    }

    const firstName =
      (tenant.firstName || '').trim() ||
      (tenant.companyName || '').trim().split(/\s+/)[0] ||
      'Tenant';
    const lastName =
      (tenant.lastName || '').trim() ||
      (tenant.companyName || '').trim().split(/\s+/).slice(1).join(' ') ||
      'User';

    let alreadyHadAccount = false;
    let issuedPassword: string | null = null;

    if (!user) {
      issuedPassword = rawPassword || generatePortalPassword();
      const passwordHash = await passwordService.hash(issuedPassword);
      const createdUser = await prisma.user.create({
        data: {
          companyId,
          email,
          passwordHash,
          emailVerified: true,
          isActive: true,
          mustChangePassword: false,
          profile: {
            create: {
              firstName,
              lastName,
              mobile: tenant.mobile || tenant.phone || null,
            },
          },
        },
        select: { id: true, email: true, isActive: true },
      });
      user = { ...createdUser, userRoles: [] };
    } else {
      alreadyHadAccount = true;
      const updateData: Record<string, unknown> = { isActive: true };
      if (rawPassword) {
        issuedPassword = rawPassword;
        updateData.passwordHash = await passwordService.hash(rawPassword);
        updateData.passwordChangedAt = new Date();
      }
      await prisma.user.update({ where: { id: user.id }, data: updateData });
    }

    await prisma.userRole.upsert({
      where: { uq_user_role: { userId: user.id, roleId: tenantRole.id } },
      create: { userId: user.id, roleId: tenantRole.id, propertyId: lease.propertyId, grantedBy: actorUserId },
      update: { propertyId: lease.propertyId },
    });

    const existingResident = await prisma.resident.findFirst({
      where: { companyId, tenantId },
      orderBy: { createdAt: 'desc' },
    });

    const resident = existingResident
      ? await prisma.resident.update({
          where: { id: existingResident.id },
          data: {
            userId: user.id,
            propertyId: lease.propertyId,
            unitId: lease.unitId,
            leaseId: lease.id,
            residentType: 'primary_tenant',
            firstName,
            lastName,
            email,
            mobile: tenant.mobile || tenant.phone || existingResident.mobile,
            hasPortalAccess: true,
            isActive: true,
          },
        })
      : await prisma.resident.create({
          data: {
            companyId,
            propertyId: lease.propertyId,
            unitId: lease.unitId,
            leaseId: lease.id,
            userId: user.id,
            tenantId,
            residentType: 'primary_tenant',
            firstName,
            lastName,
            email,
            mobile: tenant.mobile || tenant.phone || null,
            hasPortalAccess: true,
            isActive: true,
          },
        });

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { code: true },
    });

    return {
      enabled: true,
      userId: user.id,
      email: user.email,
      companyCode: company?.code || '',
      temporaryPassword: issuedPassword,
      alreadyHadAccount,
      residentId: resident.id,
      unitNumber: lease.unit?.unitNumber || null,
      propertyName: lease.property?.name || null,
      leaseNumber: lease.leaseNumber || null,
    };
  }

  async disable(tenantId: string, companyId: string) {
    const result = await prisma.resident.updateMany({
      where: { companyId, tenantId, hasPortalAccess: true },
      data: { hasPortalAccess: false, isActive: false },
    });
    return { disabledCount: result.count };
  }
}

export const tenantsService       = new TenantsService();
export const kycService           = new KycService();
export const blacklistService     = new BlacklistService();
export const emergencyContactsService = new EmergencyContactsService();
export const tenantNotesService   = new TenantNotesService();
export const tenantPortalAccessService = new TenantPortalAccessService();
