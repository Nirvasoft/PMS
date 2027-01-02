import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { geocodingService } from '../../common/geocoding.service';
import { storageService } from '../documents/services/storage.service';
import { PROPERTY_TYPES, FACILITY_TYPES } from './seeds/seedData';
import { currencyRatesService } from '../billing/currencyRates.service';
import { validateContactChannels, legacyColumnsFromChannels } from './contactChannels';
import { invalidateMallPublicCache } from '../mall/publicCache';
import { isV6ErpActive } from '../integrations/v6Status.helper';
import { stripServerKeys } from '../../common/http/dtoSanitizer';

// ── Allowed status transitions ────────────────
const STATUS_TRANSITIONS: Record<string, string[]> = {
  active:           ['under_renovation', 'decommissioned'],
  under_renovation: ['active', 'decommissioned'],
  decommissioned:   [],
};

// ── Valid billing days ────────────────────────
const MAX_BILLING_DAY = 28;

// ═══════════════════════════════════════════════════
// PROPERTY TYPES SEED
// ═══════════════════════════════════════════════════
export async function seedPropertyTypes() {
  const [existingProps, existingFacs] = await Promise.all([
    prisma.propertyType.findMany({ select: { code: true } }),
    prisma.facilityType.findMany({ select: { code: true } }),
  ]);
  const propCodes = new Set(existingProps.map((p) => p.code));
  const facCodes = new Set(existingFacs.map((f) => f.code));
  const missingProps = PROPERTY_TYPES.filter((t) => !propCodes.has(t.code));
  const missingFacs = FACILITY_TYPES.filter((f) => !facCodes.has(f.code));
  if (missingProps.length > 0) {
    await prisma.propertyType.createMany({ data: missingProps, skipDuplicates: true });
  }
  if (missingFacs.length > 0) {
    await prisma.facilityType.createMany({ data: missingFacs, skipDuplicates: true });
  }
  const created = missingProps.length + missingFacs.length;
  if (created > 0) logger.info(`Seeded ${created} property/facility types`);
}

// ═══════════════════════════════════════════════════
// MAIN PROPERTIES SERVICE
// ═══════════════════════════════════════════════════
export class PropertiesService {

  // ── List ─────────────────────────────────────
  async findAll(companyId: string, query: {
    search?: string; branchId?: string; propertyType?: string;
    status?: string; regionId?: string;
    page?: number; limit?: number; sort?: string; order?: string;
    propertyIds?: string[];
  }) {
    const { search, branchId, propertyType, status, regionId, propertyIds, page = 1, limit = 20, sort, order } = query;
    const where: Record<string, unknown> = { companyId, deletedAt: null };

    // Property-level access scoping
    if (propertyIds && propertyIds.length > 0) {
      where.id = { in: propertyIds };
    }

    if (branchId) where.branchId = branchId;
    if (propertyType) where.propertyType = propertyType;
    if (status) where.status = status;
    if (regionId) where.regionProperties = { some: { regionId } };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
        { legalName: { contains: search, mode: 'insensitive' } },
      ];
    }

    const dir: 'asc' | 'desc' = order === 'desc' ? 'desc' : 'asc';
    const includeClause = {
      branch: { select: { id: true, name: true } },
      businessUnit: { select: { id: true, name: true } },
      regionProperties: { include: { region: { select: { id: true, name: true } } } },
      manager: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      photos: { where: { isCover: true }, take: 1 },
      _count: { select: { facilities: true, contacts: true, units: { where: { deletedAt: null } } } },
    };

    if (sort === 'units') {
      const allMatching = await prisma.property.findMany({
        where,
        select: {
          id: true,
          name: true,
          _count: { select: { units: { where: { deletedAt: null } } } },
        },
      });
      const total = allMatching.length;
      const mult = dir === 'asc' ? 1 : -1;
      allMatching.sort((a, b) => {
        const diff = (a._count.units - b._count.units) * mult;
        return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });
      const pageIds = allMatching.slice((page - 1) * limit, page * limit).map((r) => r.id);
      if (pageIds.length === 0) {
        return { data: [], meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
      }
      const rows = await prisma.property.findMany({
        where: { id: { in: pageIds } },
        include: includeClause,
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = pageIds.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
      return {
        data: ordered.map((p) => this.formatProperty(p)),
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      };
    }

    let orderBy: any = { name: 'asc' };
    if (sort === 'name') {
      orderBy = { name: dir };
    } else if (sort === 'propertyType') {
      orderBy = [{ propertyType: dir }, { name: 'asc' }];
    } else if (sort === 'city') {
      orderBy = [{ city: { sort: dir, nulls: 'last' } }, { name: 'asc' }];
    }

    const [data, total] = await Promise.all([
      prisma.property.findMany({
        where,
        include: includeClause,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.property.count({ where }),
    ]);

    return {
      data: data.map((p) => this.formatProperty(p)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ── Minimal scoped list (for context switchers, e.g. sidebar "Active Property") ──
  async listMinimal(companyId: string, propertyIds?: string[]) {
    const where: Record<string, unknown> = { companyId, deletedAt: null };
    if (propertyIds && propertyIds.length > 0) where.id = { in: propertyIds };
    return prisma.property.findMany({
      where,
      select: { id: true, name: true, code: true, currency: true, billingCycle: true, billingDay: true, settings: true },
      orderBy: { name: 'asc' },
    });
  }

  // ── Get one ───────────────────────────────────
  async findById(propertyId: string, companyId?: string) {
    const property = await prisma.property.findFirst({
      where: { id: propertyId, ...(companyId ? { companyId } : {}) },
      include: {
        branch: { select: { id: true, name: true } },
        businessUnit: { select: { id: true, name: true } },
        regionProperties: { include: { region: { select: { id: true, name: true } } } },
        propertyTypeRef: true,
        manager: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }] },
        facilities: { include: { facilityType: true }, where: { isActive: true } },
        contacts: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        _count: { select: { units: { where: { deletedAt: null } } } },
      },
    });
    if (!property || property.deletedAt) throw AppError.notFound('Property');
    return this.formatProperty(property);
  }

  // ── Create ────────────────────────────────────
  async create(dto: Record<string, unknown>, companyId: string, userId: string) {
    const rawCode = dto.code ? String(dto.code).trim() : '';
    if (!rawCode) {
      throw new AppError(400, 'PROPERTY_CODE_REQUIRED', 'Property code is required');
    }
    const code = rawCode.toUpperCase();
    const existing = await prisma.property.findUnique({
      where: { uq_property_code_company: { code, companyId } },
    });
    if (existing) {
      throw new AppError(409, 'PROPERTY_CODE_EXISTS', `Property code "${code}" is already in use`);
    }
    dto.code = code;

    // Validate limits
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
    const settings = (company?.settings ?? {}) as Record<string, unknown>;
    const maxProperties = settings.maxProperties as number | undefined;
    if (maxProperties) {
      const count = await prisma.property.count({ where: { companyId, deletedAt: null } });
      if (count >= maxProperties) throw new AppError(402, 'PROPERTY_LIMIT_REACHED', `Plan allows up to ${maxProperties} properties`);
    }

    // Validate billing day
    if (dto.billingDay && ((dto.billingDay as number) < 1 || (dto.billingDay as number) > MAX_BILLING_DAY)) {
      throw new AppError(400, 'INVALID_BILLING_DAY', `Billing day must be between 1 and ${MAX_BILLING_DAY}`);
    }

    // Validate year built
    const currentYear = new Date().getFullYear();
    if (dto.yearBuilt && ((dto.yearBuilt as number) < 1800 || (dto.yearBuilt as number) > currentYear + 5)) {
      throw new AppError(400, 'INVALID_YEAR_BUILT', `Year built must be between 1800 and ${currentYear + 5}`);
    }

    // Auto-geocode if address present but no coordinates
    if ((dto.addressLine1 || dto.city) && !dto.geoLat && !dto.geoLng) {
      const coords = await geocodingService.geocodeFromFields(dto as any);
      if (coords) {
        dto.geoLat = coords.lat;
        dto.geoLng = coords.lng;
        logger.info(`Auto-geocoded new property "${dto.name}" → ${coords.lat}, ${coords.lng}`);
      }
    }

    // Strip undefined & server-controlled keys so request bodies can never override companyId/id/deletedAt
    const cleanDto = Object.fromEntries(
      Object.entries(stripServerKeys(dto)).filter(([, v]) => v !== undefined),
    );

    const property = await prisma.property.create({
      data: { ...cleanDto, companyId } as any,
    });

    // Record initial status
    await prisma.propertyStatusHistory.create({
      data: { propertyId: property.id, toStatus: 'active', changedBy: userId },
    });

    // Auto-seed the property's currency as the Base Currency in Currency Setup
    // so that all currency dropdowns immediately show it without manual setup.
    if (property.currency) {
      await currencyRatesService.seedBaseCurrency(companyId, property.id, property.currency);
    }

    // If the creator is property-scoped via their role's `role_properties` (and does not
    // already have company-wide access), automatically grant the newly created property to
    // those scoped roles so the creator immediately sees and can manage the property they created.
    const creatorRoles = await prisma.userRole.findMany({
      where: { userId },
      select: {
        roleId: true,
        propertyId: true,
        role: {
          select: {
            name: true,
            isActive: true,
            roleProperties: { select: { propertyId: true } },
          },
        },
      },
    });
    const activeCreatorRoles = creatorRoles.filter((ur) => ur.role.isActive);
    const hasCompanyWideAccess = activeCreatorRoles.some(
      (ur) =>
        ur.role.name.toLowerCase().replace(/\s+/g, '_') === 'super_admin' ||
        (!ur.propertyId && ur.role.roleProperties.length === 0),
    );
    if (!hasCompanyWideAccess) {
      const scopedRoleIds = Array.from(
        new Set(
          activeCreatorRoles
            .filter((ur) => !ur.propertyId && ur.role.roleProperties.length > 0)
            .map((ur) => ur.roleId),
        ),
      );
      if (scopedRoleIds.length > 0) {
        await prisma.roleProperty.createMany({
          data: scopedRoleIds.map((roleId) => ({ roleId, propertyId: property.id })),
          skipDuplicates: true,
        });
      }
    }

    return property;
  }

  // ── Update ────────────────────────────────────
  async update(propertyId: string, dto: Record<string, unknown>, companyId: string) {
    const existing = await prisma.property.findFirst({ where: { id: propertyId, companyId, deletedAt: null } });
    if (!existing) throw AppError.notFound('Property');

    // Currency is locked while an active lease exists — units and invoices are already priced in it.
    // With no active lease, the client's currency-unlock override (edit-mode passcode) may change it.
    if (dto.currency) {
      const activeLeases = await prisma.lease.count({ where: { propertyId, status: 'active' } });
      if (activeLeases > 0) delete dto.currency;
    }

    // Auto-geocode if address changed but no coordinates provided
    const addressChanged = dto.addressLine1 || dto.city || dto.state || dto.country || dto.postalCode;
    if (addressChanged && !dto.geoLat && !dto.geoLng) {
      const merged = {
        addressLine1: (dto.addressLine1 as string) ?? existing.addressLine1,
        city: (dto.city as string) ?? existing.city,
        state: (dto.state as string) ?? existing.state,
        postalCode: (dto.postalCode as string) ?? existing.postalCode,
        country: (dto.country as string) ?? existing.country,
      };
      const coords = await geocodingService.geocodeFromFields(merged);
      if (coords) {
        dto.geoLat = coords.lat;
        dto.geoLng = coords.lng;
        logger.info(`Auto-geocoded updated property ${propertyId} → ${coords.lat}, ${coords.lng}`);
      }
    }

    // Merge settings JSON rather than overwriting other settings keys (e.g. defaultServiceCharge)
    if (dto.settings && typeof dto.settings === 'object' && !Array.isArray(dto.settings)) {
      const existingSettings =
        existing.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings)
          ? (existing.settings as Record<string, unknown>)
          : {};
      const mergedSettings: Record<string, unknown> = {
        ...existingSettings,
        ...(dto.settings as Record<string, unknown>),
      };
      if (await isV6ErpActive(companyId, propertyId)) {
        mergedSettings.useAccountAndJournalEntry = false;
      }
      dto.settings = mergedSettings;
    }

    const safeUpdate = stripServerKeys(dto);
    const updated = await prisma.property.update({ where: { id: propertyId }, data: safeUpdate as any });

    // If the property currency changed, keep Currency Setup in sync.
    if (dto.currency && typeof dto.currency === 'string' && dto.currency !== existing.currency) {
      await currencyRatesService.seedBaseCurrency(companyId, propertyId, dto.currency as string);
    }

    return updated;
  }

  // ── Status change ─────────────────────────────
  async updateStatus(propertyId: string, dto: { status: string; reason?: string }, userId: string, companyId: string) {
    const property = await prisma.property.findFirst({ where: { id: propertyId, companyId, deletedAt: null } });
    if (!property) throw AppError.notFound('Property');

    const allowed = STATUS_TRANSITIONS[property.status] || [];
    if (!allowed.includes(dto.status)) {
      throw new AppError(400, 'INVALID_STATUS_TRANSITION', `Cannot transition from '${property.status}' to '${dto.status}'`);
    }

    // Block decommission if has active leases (stub — no leases table yet)
    // Will be enforced in Phase 2 Module 2.4

    await prisma.propertyStatusHistory.create({
      data: { propertyId, fromStatus: property.status, toStatus: dto.status, reason: dto.reason, changedBy: userId },
    });

    return prisma.property.update({ where: { id: propertyId }, data: { status: dto.status } });
  }

  // ── Status history ────────────────────────────
  async getStatusHistory(propertyId: string) {
    return prisma.propertyStatusHistory.findMany({
      where: { propertyId },
      include: {
        changedByUser: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { changedAt: 'desc' },
    });
  }

  // ── Summary stats ─────────────────────────────
  async getPropertyStats(propertyId: string) {
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { totalUnits: true },
    });
    if (!property) throw AppError.notFound('Property');

    const now = new Date();
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const [statusCounts, activeLeases, expiringLeases] = await Promise.all([
      prisma.unit.groupBy({
        by: ['status'],
        where: { propertyId, deletedAt: null },
        _count: true,
      }),
      prisma.lease.count({ where: { propertyId, status: 'active' } }),
      prisma.lease.count({
        where: { propertyId, status: 'active', endDate: { gte: now, lte: in30Days } },
      }),
    ]);

    const unitCounts = { available: 0, occupied: 0, reserved: 0, maintenance: 0, not_for_rent: 0 };
    let totalCounted = 0;
    for (const s of statusCounts) {
      (unitCounts as any)[s.status] = s._count;
      totalCounted += s._count;
    }

    const occupancyRate = totalCounted > 0 ? Math.round((unitCounts.occupied / totalCounted) * 100) : 0;

    return {
      totalUnits: totalCounted,
      occupiedUnits: unitCounts.occupied,
      availableUnits: unitCounts.available,
      maintenanceUnits: unitCounts.maintenance,
      occupancyRate,
      activeLeases,
      expiringLeases,
    };
  }

  // ── Company-level stats ───────────────────────
  async getStats(companyId: string) {
    const [total, active, byType, byStatus] = await Promise.all([
      prisma.property.count({ where: { companyId, deletedAt: null } }),
      prisma.property.count({ where: { companyId, deletedAt: null, isActive: true } }),
      prisma.property.groupBy({ by: ['propertyType'], where: { companyId, deletedAt: null }, _count: true }),
      prisma.property.groupBy({ by: ['status'], where: { companyId, deletedAt: null }, _count: true }),
    ]);
    return {
      total, active,
      byType: byType.map((g: any) => ({ type: g.propertyType, count: g._count })),
      byStatus: byStatus.map((g: any) => ({ status: g.status, count: g._count })),
    };
  }

  // ── Soft delete ───────────────────────────────
  async delete(propertyId: string, companyId: string) {
    const property = await prisma.property.findFirst({ where: { id: propertyId, companyId, deletedAt: null } });
    if (!property) throw AppError.notFound('Property');

    const activeLeases = await prisma.lease.count({ where: { propertyId, status: 'active' } });
    if (activeLeases > 0) {
      throw AppError.conflict('This property has an active lease and cannot be deleted', 'PROPERTY_HAS_ACTIVE_LEASE');
    }

    return prisma.property.update({
      where: { id: propertyId },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  // ── Facility types catalog ────────────────────
  async getFacilityTypes() {
    return prisma.facilityType.findMany({ where: { isActive: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }

  // ── Property types catalog ────────────────────
  async getPropertyTypes() {
    return prisma.propertyType.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
  }

  // ── Facilities ────────────────────────────────
  async getFacilities(propertyId: string) {
    return prisma.propertyFacility.findMany({
      where: { propertyId },
      include: { facilityType: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addFacility(propertyId: string, dto: Record<string, unknown>) {
    const safeData = stripServerKeys(dto, ['propertyId']);
    return prisma.propertyFacility.create({
      data: { ...(safeData as any), propertyId },
      include: { facilityType: true },
    });
  }

  async updateFacility(propertyId: string, facilityId: string, dto: Record<string, unknown>) {
    const fac = await prisma.propertyFacility.findFirst({ where: { id: facilityId, propertyId } });
    if (!fac) throw AppError.notFound('Facility');
    const safeData = stripServerKeys(dto, ['propertyId']);
    return prisma.propertyFacility.update({ where: { id: fac.id }, data: safeData as any, include: { facilityType: true } });
  }

  async removeFacility(propertyId: string, facilityId: string) {
    const fac = await prisma.propertyFacility.findFirst({ where: { id: facilityId, propertyId } });
    if (!fac) throw AppError.notFound('Facility');
    await prisma.propertyFacility.delete({ where: { id: facilityId } });
  }

  // ── Contacts ──────────────────────────────────
  async getContacts(propertyId: string) {
    return prisma.propertyContact.findMany({
      where: { propertyId },
      orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
    });
  }

  /** Validates `channels` (when sent) and keeps the legacy phone / mobile / email columns in sync with it. */
  private contactData(dto: Record<string, unknown>): Record<string, unknown> {
    const { channels, ...rest } = dto;
    if (channels === undefined) return rest;
    const valid = validateContactChannels(channels);
    return { ...rest, channels: valid as any, ...legacyColumnsFromChannels(valid) };
  }

  async addContact(propertyId: string, dto: Record<string, unknown>) {
    const data = this.contactData(dto);
    // Only one primary contact per property: marking this one primary clears the flag on the others.
    const created = await prisma.$transaction(async (tx) => {
      if (data.isPrimary === true) {
        await tx.propertyContact.updateMany({ where: { propertyId, isPrimary: true }, data: { isPrimary: false } });
      }
      return tx.propertyContact.create({ data: { propertyId, ...(data as any) } });
    });
    invalidateMallPublicCache(propertyId); // the public page shows the leasing contact
    return created;
  }

  async updateContact(propertyId: string, contactId: string, dto: Record<string, unknown>) {
    const contact = await prisma.propertyContact.findFirst({ where: { id: contactId, propertyId } });
    if (!contact) throw AppError.notFound('Contact');
    const data = this.contactData(dto);
    const updated = await prisma.$transaction(async (tx) => {
      if (data.isPrimary === true) {
        await tx.propertyContact.updateMany({
          where: { propertyId, isPrimary: true, id: { not: contactId } },
          data: { isPrimary: false },
        });
      }
      return tx.propertyContact.update({ where: { id: contactId }, data: data as any });
    });
    invalidateMallPublicCache(propertyId);
    return updated;
  }

  async removeContact(propertyId: string, contactId: string) {
    const contact = await prisma.propertyContact.findFirst({ where: { id: contactId, propertyId } });
    if (!contact) throw AppError.notFound('Contact');
    await prisma.propertyContact.delete({ where: { id: contactId } });
    invalidateMallPublicCache(propertyId);
  }

  // ── Photos ────────────────────────────────────
  async getPhotos(propertyId: string) {
    return prisma.propertyPhoto.findMany({
      where: { propertyId },
      orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
    });
  }

  async uploadPhotos(propertyId: string, files: Express.Multer.File[], uploadedBy: string) {
    const sharp = (await import('sharp')).default;
    const property = await prisma.property.findUnique({ where: { id: propertyId } });
    if (!property) throw AppError.notFound('Property');

    const existing = await prisma.propertyPhoto.count({ where: { propertyId } });
    const hasNoCover = (await prisma.propertyPhoto.count({ where: { propertyId, isCover: true } })) === 0;

    const created = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const ts = Date.now();
      const baseName = file.originalname.replace(/\.[^.]+$/, '');

      // ── Resize main image (max 1920px wide, JPEG 85%) ──
      let mainBuffer: Buffer;
      try {
        mainBuffer = await sharp(file.buffer)
          .resize({ width: 1920, withoutEnlargement: true })
          .jpeg({ quality: 85, progressive: true })
          .toBuffer();
      } catch {
        // If sharp fails (e.g. non-image), fall back to original buffer
        mainBuffer = file.buffer;
      }

      const mainKey = `photos/${propertyId}/${ts}_${i}_${baseName}.jpg`;
      await storageService.saveFile(mainKey, mainBuffer, 'image/jpeg', { isPublic: true });
      const mainUrl = storageService.getFileUrl(mainKey);

      const isCover = hasNoCover && i === 0 && existing === 0;
      const photo = await prisma.propertyPhoto.create({
        data: {
          propertyId,
          storageKey: mainKey,
          url: mainUrl,
          isCover,
          sortOrder: existing + i,
          uploadedBy,
        },
      });

      if (isCover) {
        await prisma.property.update({ where: { id: propertyId }, data: { coverImageUrl: mainUrl } });
      }

      created.push(photo);
      logger.info(`Photo uploaded: ${mainKey} (${file.buffer.length} → ${mainBuffer.length} bytes)`);
    }

    return created;
  }

  async reorderPhotos(propertyId: string, order: string[]) {
    for (let i = 0; i < order.length; i++) {
      await prisma.propertyPhoto.updateMany({
        where: { id: order[i], propertyId },
        data: { sortOrder: i },
      });
    }
  }

  async setCoverPhoto(propertyId: string, photoId: string) {
    const existing = await prisma.propertyPhoto.findFirst({ where: { id: photoId, propertyId } });
    if (!existing) throw AppError.notFound('Photo');
    await prisma.propertyPhoto.updateMany({ where: { propertyId }, data: { isCover: false } });
    const photo = await prisma.propertyPhoto.update({
      where: { id: existing.id },
      data: { isCover: true },
    });
    await prisma.property.update({ where: { id: propertyId }, data: { coverImageUrl: photo.url } });
    return photo;
  }

  async deletePhoto(propertyId: string, photoId: string) {
    const photo = await prisma.propertyPhoto.findFirst({ where: { id: photoId, propertyId } });
    if (!photo) throw AppError.notFound('Photo');

    await storageService.deleteFile(photo.storageKey);
    await prisma.propertyPhoto.delete({ where: { id: photoId } });

    // Promote next photo to cover if deleted was cover
    if (photo.isCover) {
      const next = await prisma.propertyPhoto.findFirst({
        where: { propertyId },
        orderBy: { sortOrder: 'asc' },
      });
      if (next) {
        await prisma.propertyPhoto.update({ where: { id: next.id }, data: { isCover: true } });
        await prisma.property.update({ where: { id: propertyId }, data: { coverImageUrl: next.url } });
      } else {
        await prisma.property.update({ where: { id: propertyId }, data: { coverImageUrl: null } });
      }
    }
  }

  // ── Nearby Search (Haversine) ──────────────
  async findNearby(companyId: string, query: {
    lat: number; lng: number; radiusKm?: number;
    excludePropertyId?: string; limit?: number;
  }) {
    const { lat, lng, radiusKm = 5, excludePropertyId, limit = 20 } = query;
    const EARTH_RADIUS_KM = 6371;

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw AppError.validation('lat must be between -90 and 90, and lng must be between -180 and 180');
    }
    const safeRadiusKm = Number.isFinite(radiusKm) && radiusKm > 0 ? Math.min(radiusKm, 20000) : 5;
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 100) : 20;

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const cleanExcludeId = typeof excludePropertyId === 'string' && excludePropertyId.trim()
      ? excludePropertyId.trim()
      : undefined;
    if (cleanExcludeId && !UUID_RE.test(cleanExcludeId)) {
      throw AppError.validation('excludePropertyId must be a valid UUID');
    }

    const excludeSql = cleanExcludeId
      ? Prisma.sql`AND p.id != ${cleanExcludeId}::uuid`
      : Prisma.empty;

    // Parameterized Haversine distance query (immune to SQL injection)
    const results = await prisma.$queryRaw<Array<{
      id: string; name: string; code: string | null;
      property_type: string; status: string;
      address_line1: string | null; city: string | null; country: string | null;
      geo_lat: number; geo_lng: number;
      cover_image_url: string | null;
      distance_km: number;
    }>>(Prisma.sql`
      SELECT
        p.id, p.name, p.code, p.property_type, p.status,
        p.address_line1, p.city, p.country,
        p.geo_lat, p.geo_lng, p.cover_image_url,
        (
          ${EARTH_RADIUS_KM} * ACOS(
            GREATEST(-1.0, LEAST(1.0, COS(RADIANS(${lat})) * COS(RADIANS(p.geo_lat))
            * COS(RADIANS(p.geo_lng) - RADIANS(${lng}))
            + SIN(RADIANS(${lat})) * SIN(RADIANS(p.geo_lat))))
          )
        ) AS distance_km
      FROM properties p
      WHERE p.company_id = ${companyId}::uuid
        AND p.deleted_at IS NULL
        AND p.geo_lat IS NOT NULL
        AND p.geo_lng IS NOT NULL
        ${excludeSql}
      ORDER BY distance_km ASC
      LIMIT ${safeLimit}
    `);

    // Filter by radius in JS (cheaper than HAVING with the same expression)
    return results
      .filter((r) => r.distance_km <= safeRadiusKm)
      .map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        propertyType: r.property_type,
        status: r.status,
        addressLine1: r.address_line1,
        city: r.city,
        country: r.country,
        geoLat: r.geo_lat,
        geoLng: r.geo_lng,
        coverImageUrl: r.cover_image_url,
        distanceKm: Math.round(r.distance_km * 100) / 100,
      }));
  }

  // ── Helper ────────────────────────────────────
  private formatProperty(p: Record<string, any>) {
    return {
      ...p,
      ...(typeof p._count?.units === 'number' ? { totalUnits: p._count.units } : {}),
      regions: p.regionProperties?.map((rp: any) => rp.region) ?? [],
      regionProperties: undefined,
      coverImageUrl: p.coverImageUrl ?? p.photos?.find((ph: any) => ph.isCover)?.url ?? p.imageUrl,
    };
  }
}

export const propertiesService = new PropertiesService();
