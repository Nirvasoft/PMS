import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { sequenceService } from '../../../common/sequence.service';
import { calcLeaseTermMonths, daysUntilExpiry, getBillingCycleMonths } from './helpers';
import { webhookLeaseCreated } from '../../../common/webhookHooks';
import { unitsService, metersService } from '../../units/units.service';
import { ensureScheduleTypeColumn, setLeaseDraftScheduleType } from '../../billing/scheduleType.helper';
import { toSignedPrivateFileUrl } from '../../../common/privateFiles';

export class LeasesService {
  // Looks up the Currency Setup rate matching `currency` as of right now — used to
  // snapshot a lease's currencyRate server-side so it can't be spoofed via the request
  // body, and so it stays put even if the Currency Setup row is edited later.
  private async latestCurrencyRate(companyId: string, propertyId: string, currency: string) {
    const row = await prisma.currencyRate.findFirst({
      where: { companyId, propertyId, currency, isActive: true },
      orderBy: { effectiveDate: 'desc' },
    });
    return row?.rate ?? null;
  }

  // ── List ──────────────────────────────────
  async findAll(companyId: string, query: {
    search?: string; propertyId?: string; unitId?: string; tenantId?: string;
    status?: string; floorNumber?: number; expiringWithinDays?: number;
    page?: number; limit?: number; sort?: string; order?: 'asc' | 'desc';
  }) {
    const { search, propertyId, unitId, tenantId, status, floorNumber, expiringWithinDays, page = 1, limit = 20, sort, order } = query;
    const where: Record<string, unknown> = { companyId, deletedAt: null };
    if (propertyId) where.propertyId = propertyId;
    if (unitId)     where.unitId = unitId;
    if (tenantId)   where.tenantId = tenantId;
    if (status)     where.status = status;
    if (floorNumber !== undefined) {
      where.unit = { floorNumber };
    }
    if (expiringWithinDays) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() + expiringWithinDays);
      where.endDate = { lte: cutoff };
      // expiringWithinDays implies active/approved — only override status if caller
      // didn't explicitly specify one; log a conflict rather than silently ignoring
      if (!status) {
        where.status = { in: ['active', 'approved'] };
      }
    }
    if (search) {
      where.OR = [
        { leaseNumber: { contains: search, mode: 'insensitive' } },
        { unit: { unitNumber: { contains: search, mode: 'insensitive' } } },
        { tenant: { code: { contains: search, mode: 'insensitive' } } },
        { tenant: { firstName: { contains: search, mode: 'insensitive' } } },
        { tenant: { lastName: { contains: search, mode: 'insensitive' } } },
        { tenant: { companyName: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const fullSelect = {
      id: true, leaseNumber: true, status: true,
      startDate: true, endDate: true, leaseTermMonths: true,
      rentAmount: true, currency: true, billingCycle: true, securityDeposit: true,
      paymentType: true, shopName: true,
      esignStatus: true, createdAt: true,
      unit:     { select: { id: true, unitNumber: true, unitType: true, areaSqft: true, floorNumber: true, floorLabel: true, status: true, shopProfile: { select: { brandName: true } } } },
      property: { select: { id: true, name: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true } },
      tenant:   { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true, email: true, mobile: true, phone: true } },
    };

    const dir: 'asc' | 'desc' = order === 'desc' ? 'desc' : 'asc';
    let raw: Array<any>;
    let total: number;

    if (sort === 'code' || sort === 'tenant') {
      const sortRows = await prisma.lease.findMany({
        where,
        select: {
          id: true,
          createdAt: true,
          tenant: { select: { firstName: true, lastName: true, companyName: true } },
        },
      });
      total = sortRows.length;
      const mult = dir === 'asc' ? 1 : -1;
      const compareNullable = (a: string | null | undefined, b: string | null | undefined) => {
        const av = (a ?? '').trim();
        const bv = (b ?? '').trim();
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        return av.localeCompare(bv, undefined, { sensitivity: 'base', numeric: true }) * mult;
      };
      sortRows.sort((a, b) => {
        const aVal = sort === 'code'
          ? a.tenant?.firstName
          : (a.tenant?.lastName || a.tenant?.companyName);
        const bVal = sort === 'code'
          ? b.tenant?.firstName
          : (b.tenant?.lastName || b.tenant?.companyName);
        const cmp = compareNullable(aVal, bVal);
        return cmp !== 0 ? cmp : b.createdAt.getTime() - a.createdAt.getTime();
      });
      const pageIds = sortRows.slice((page - 1) * limit, page * limit).map((r) => r.id);
      if (pageIds.length === 0) {
        raw = [];
      } else {
        const fetched = await prisma.lease.findMany({
          where: { id: { in: pageIds } },
          select: fullSelect,
        });
        const byId = new Map(fetched.map((r) => [r.id, r]));
        raw = pageIds.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
      }
    } else {
      let orderBy: any = { createdAt: 'desc' };
      if (sort === 'leaseNumber') {
        orderBy = [{ leaseNumber: dir }, { createdAt: 'desc' }];
      } else if (sort === 'unitNumber') {
        orderBy = [{ unit: { unitNumber: dir } }, { createdAt: 'desc' }];
      } else if (sort === 'rentAmount') {
        orderBy = [{ rentAmount: dir }, { createdAt: 'desc' }];
      }

      [raw, total] = await Promise.all([
        prisma.lease.findMany({
          where,
          select: fullSelect,
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.lease.count({ where }),
      ]);
    }

    const data = raw.map((l) => ({
      ...l,
      leaseDocumentUrl: toSignedPrivateFileUrl(l.leaseDocumentUrl, companyId),
      shopName: l.shopName || l.unit?.shopProfile?.brandName || null,
      tenant: { ...l.tenant, displayName: l.tenant.tenantType === 'company' ? l.tenant.companyName : `${l.tenant.firstName || ''} ${l.tenant.lastName || ''}`.trim() },
      daysUntilExpiry: daysUntilExpiry(l.endDate),
    }));

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  // ── Get one ──────────────────────────────
  async findById(id: string, companyId: string) {
    const lease = await prisma.lease.findFirst({
      where: { id, companyId, deletedAt: null },
      include: {
        unit:     { select: { id: true, unitNumber: true, unitType: true, areaSqft: true, floorNumber: true, floorLabel: true, currency: true } },
        property: {
          select: {
            id: true,
            name: true,
            currency: true,
            coverImageUrl: true,
            imageUrl: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
            contacts: {
              select: { phone: true, mobile: true, name: true, role: true },
              take: 5,
            },
          },
        },
        company: {
          select: {
            id: true,
            name: true,
            legalName: true,
            phone: true,
            email: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
          },
        },
        tenant:   { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true, email: true, mobile: true } },
        creator:  { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        approver: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        amendments:         { orderBy: { amendmentNumber: 'asc' } },
        escalationSchedule: { orderBy: { effectiveDate: 'asc' } },
        esignRecipients:    { orderBy: { createdAt: 'asc' } },
        renewalLeases:      { select: { id: true, leaseNumber: true, status: true, startDate: true, endDate: true } },
        parentLease:        { select: { id: true, leaseNumber: true, status: true } },
        billingSchedules: {
          where: {
            status: { not: 'cancelled' },
            chargeType: {
              code: { notIn: ['RENT', 'rent', 'SECURITY_DEPOSIT', 'security_deposit'] },
              category: { notIn: ['rent'] },
            },
          },
          select: {
            id: true, amount: true, description: true,
            chargeType: { select: { id: true, code: true, name: true, category: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        invoices: {
          where: { status: { not: 'void' }, invoiceType: 'invoice' },
          select: {
            lines: {
              where: { periodFrom: null },
              select: {
                id: true, amount: true, description: true,
                chargeType: { select: { id: true, code: true, name: true, category: true } },
              },
              orderBy: { sortOrder: 'asc' },
            },
          },
        },
      },
    });
    if (!lease) throw AppError.notFound('Lease');

    const tenant = lease.tenant;
    const { billingSchedules, invoices: directInvoices, ...leaseRest } = lease as any;
    const isVisibleLeaseCharge = (item: any) => {
      const code = (item.chargeType?.code || '').trim().toUpperCase();
      const cat = (item.chargeType?.category || '').trim().toLowerCase();
      const name = (item.chargeType?.name || '').trim().toLowerCase();
      const desc = (item.description || '').trim().toLowerCase();
      if (code === 'RENT' || code === 'SECURITY_DEPOSIT') return false;
      if (cat === 'rent') return false;
      if (name === 'security deposit' || desc.startsWith('security deposit')) return false;
      return true;
    };

    const nonRentLeaseCharges = (billingSchedules || [])
      .filter(isVisibleLeaseCharge)
      .map(({ description: _desc, ...rest }: any) => rest);

    const seenChargeTypeIds = new Set<string>(
      nonRentLeaseCharges.map((c: any) => c.chargeType?.id).filter(Boolean),
    );
    for (const inv of (directInvoices || [])) {
      for (const ln of (inv.lines || [])) {
        if (!ln.chargeType?.id || seenChargeTypeIds.has(ln.chargeType.id)) continue;
        if (!isVisibleLeaseCharge(ln)) continue;
        // Also exclude Deposit category lines (already shown as Lease Security Deposit)
        const cat = (ln.chargeType.category || '').trim().toLowerCase();
        const code = (ln.chargeType.code || '').trim().toUpperCase();
        if (cat === 'deposit' || code === 'DEPOSIT') continue;
        seenChargeTypeIds.add(ln.chargeType.id);
        nonRentLeaseCharges.push({
          id: ln.id,
          amount: ln.amount,
          chargeType: ln.chargeType,
        });
      }
    }

    // payment_type, partial_amount are read via raw SQL for safety across migrations.
    const extraRows = await prisma.$queryRaw<Array<{ payment_type: string | null; partial_amount: any }>>`
      SELECT "payment_type", "partial_amount" FROM "leases" WHERE "id" = ${id}::uuid
    `;

    // Floor label is sourced live from Floor Setup (not the unit's own copy)
    // so it stays in sync if the floor is renamed later.
    const floorSetup = lease.unit.floorNumber != null
      ? await prisma.floorSetup.findFirst({
          where: { propertyId: lease.propertyId, floorNumber: lease.unit.floorNumber },
          select: { floorLabel: true },
        })
      : null;

    const convertedLead = await prisma.lead.findFirst({
      where: {
        companyId,
        OR: [
          { convertedLeaseId: id },
          { convertedTenantId: lease.tenantId },
        ],
      },
      select: {
        id: true,
        companyName: true,
        shopName: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    const leadShopName = convertedLead?.shopName
      || convertedLead?.companyName
      || null;

    const resolvedShopName = lease.shopName || leadShopName || null;

    return {
      ...leaseRest,
      leaseDocumentUrl: toSignedPrivateFileUrl(leaseRest.leaseDocumentUrl, companyId),
      paymentType: extraRows[0]?.payment_type ?? 'fully',
      partialAmount: extraRows[0]?.partial_amount != null ? Number(extraRows[0].partial_amount) : null,
      unit: {
        ...lease.unit,
        areaSqft: lease.unit.areaSqft != null ? Number(lease.unit.areaSqft) : null,
        floorLabel: floorSetup?.floorLabel ?? (lease.unit as any).floorLabel ?? null,
      },
      shopName: resolvedShopName,
      tenant: { ...tenant, displayName: tenant.tenantType === 'company' ? tenant.companyName : `${tenant.firstName || ''} ${tenant.lastName || ''}`.trim() },
      daysUntilExpiry: daysUntilExpiry(lease.endDate),
      leaseCharges: nonRentLeaseCharges,
    };
  }

  private normalizeAgreementFields(source: Record<string, any>) {
    const out: Record<string, any> = {};
    const dateKeys = ['contractStartDate', 'contractEndDate', 'renterDate', 'customerDate'] as const;
    const textKeys = [
      'shopName', 'companyName',
      'renterName', 'renterAddress', 'renterSignedName', 'renterNirc',
      'customerAddress', 'customerSignedName', 'customerNirc',
    ] as const;

    for (const k of dateKeys) {
      if (source[k] !== undefined) {
        const raw = source[k];
        if (raw === null || raw === '') {
          out[k] = null;
        } else if (typeof raw === 'string') {
          const parsed = new Date(raw);
          out[k] = Number.isNaN(parsed.getTime()) ? null : parsed;
        } else if (raw instanceof Date) {
          out[k] = raw;
        }
      }
    }

    for (const k of textKeys) {
      if (source[k] !== undefined) {
        if (source[k] === null) {
          out[k] = null;
        } else if (typeof source[k] === 'string') {
          const trimmed = source[k].trim();
          out[k] = trimmed === '' ? null : trimmed;
        }
      }
    }

    return out;
  }

  // ── Create ────────────────────────────────
  async create(companyId: string, dto: Record<string, unknown>, createdBy: string) {
    const {
      propertyId, unitId, tenantId, startDate, endDate, templateId, leaseCharges,
      rentalAgreement: _legacyRentalAgreement,
      handoverDate, paymentType, partialAmount,
      contractStartDate, contractEndDate, shopName, companyName,
      renterName, renterAddress, renterSignedName, renterNirc, renterDate,
      customerAddress, customerSignedName, customerNirc, customerDate,
      ...rest
    } = dto as any;

    const agreementData = this.normalizeAgreementFields({
      contractStartDate, contractEndDate, shopName, companyName,
      renterName, renterAddress, renterSignedName, renterNirc, renterDate,
      customerAddress, customerSignedName, customerNirc, customerDate,
    });

    const start = new Date(startDate);
    const end   = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new AppError(400, 'INVALID_DATES', 'End date must be after start date');
    }

    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw new AppError(400, 'INVALID_TENANT', 'Tenant not found');
    if (tenant.isBlacklisted) throw new AppError(403, 'TENANT_BLACKLISTED', 'Cannot create lease for blacklisted tenant');

    // Pre-load read-only data before acquiring the unit row lock so the lock stays short
    let templateClauses: unknown[] = [];
    if (templateId) {
      const tmpl = await prisma.leaseTemplate.findFirst({ where: { id: templateId, companyId } });
      if (tmpl) templateClauses = tmpl.clauses as unknown[];
    }

    const lightingMeters = await prisma.utilityMeter.findMany({
      where: { unitId, isActive: true, meterType: 'lighting' },
      select: { meterType: true, meterSerialNo: true },
    });
    const resolvedLightingCharges: Array<{
      chargeTypeId: string;
      amount: number;
      departmentCenterId: string | null;
      costCenterId: string | null;
      meterCode: string;
      description: string;
    }> = [];
    const seenLightingKeys = new Set<string>();
    for (const m of lightingMeters) {
      const lc = await metersService.resolveLightingMeterCharge(
        unitId,
        propertyId,
        companyId,
        m.meterType,
        m.meterSerialNo,
      );
      const dedupeKey = (lc?.meterCode || lc?.chargeTypeId || '').toLowerCase();
      if (lc && dedupeKey && !seenLightingKeys.has(dedupeKey)) {
        seenLightingKeys.add(dedupeKey);
        resolvedLightingCharges.push(lc);
      }
    }

    let validLeaseCharges: Array<{ chargeTypeId: string; amount: number }> = [];
    let centersByCtId = new Map<string, { departmentCenterId: string | null; costCenterId: string | null }>();
    if (Array.isArray(leaseCharges) && leaseCharges.length > 0) {
      const ctIds = leaseCharges.map((c: { chargeTypeId: string }) => c.chargeTypeId);
      const cts = await prisma.chargeType.findMany({
        where: { id: { in: ctIds } },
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
      const rentCtIds = new Set(
        cts
          .filter((ct) => {
            const code = (ct.code || '').trim().toUpperCase();
            const cat = (ct.category || '').trim().toLowerCase();
            return code === 'RENT' || cat === 'rent';
          })
          .map((ct) => ct.id),
      );
      validLeaseCharges = leaseCharges.filter((c: { chargeTypeId: string }) => !rentCtIds.has(c.chargeTypeId));
      if (validLeaseCharges.length > 0) {
        centersByCtId = await this.resolveChargeTypeCenters(companyId, propertyId, cts);
      }
    }

    let resolvedLeaseShopName = typeof agreementData.shopName === 'string' ? agreementData.shopName.trim() : '';
    if (!resolvedLeaseShopName && tenantId) {
      const convertedLead = await prisma.lead.findFirst({
        where: { companyId, convertedTenantId: tenantId, deletedAt: null },
        select: { companyName: true, shopName: true },
        orderBy: { updatedAt: 'desc' },
      });
      resolvedLeaseShopName = (convertedLead?.shopName || convertedLead?.companyName || '').trim();
    }

    await ensureScheduleTypeColumn();

    // Serialize concurrent requests on the same unit (e.g. 2 browser tabs) with SELECT ... FOR UPDATE
    const { lease, unitStatusChanged } = await prisma.$transaction(async (tx) => {
      const lockedUnits = await tx.$queryRaw<Array<{
        id: string;
        status: string;
        currency: string | null;
        unit_number: string;
        zone: string | null;
      }>>`
        SELECT "id", "status", "currency", "unit_number", "zone"
        FROM "units"
        WHERE "id" = ${unitId}::uuid AND "property_id" = ${propertyId}::uuid AND "deleted_at" IS NULL
        FOR UPDATE
      `;
      const unit = lockedUnits[0];
      if (!unit) throw new AppError(400, 'INVALID_UNIT', 'Unit not found in property');
      if (!['available', 'reserved'].includes(unit.status)) {
        throw new AppError(409, 'UNIT_NOT_AVAILABLE', `Unit status is '${unit.status}' — must be available or reserved`);
      }

      // Overlap check includes 'draft' so two tabs cannot create overlapping drafts on the same unit
      const overlap = await tx.lease.findFirst({
        where: {
          unitId,
          deletedAt: null,
          status: { in: ['draft', 'pending_approval', 'approved', 'active'] },
          startDate: { lt: end },
          endDate:   { gt: start },
        },
        select: { id: true, leaseNumber: true, status: true },
      });
      if (overlap) {
        const statusLabel = overlap.status.replace(/_/g, ' ');
        throw new AppError(
          409,
          'LEASE_OVERLAP',
          `Unit already has a ${statusLabel} lease (${overlap.leaseNumber}) overlapping these dates`,
          { conflictingLeaseId: overlap.id, conflictingLeaseNumber: overlap.leaseNumber },
        );
      }

      // Currency is bound to the P-Unit's own Currency, not chosen per-lease
      const effectiveCurrency = unit.currency || rest.currency || 'USD';
      rest.currency = effectiveCurrency;

      const currencyRate = effectiveCurrency ? await this.latestCurrencyRate(companyId, propertyId, effectiveCurrency) : null;
      const leaseNumber = await sequenceService.next(companyId, 'lease', { propertyId });

      const createdLease = await tx.lease.create({
        data: {
          companyId, propertyId, unitId, tenantId,
          templateId: templateId || null,
          leaseNumber,
          startDate: start, endDate: end,
          leaseTermMonths: calcLeaseTermMonths(start, end),
          createdBy,
          clauses: rest.clauses ?? templateClauses,
          currencyRate,
          // Convert handoverDate string → Date so Prisma doesn't reject it
          ...(handoverDate ? { handoverDate: new Date(handoverDate) } : {}),
          ...agreementData,
          ...(resolvedLeaseShopName ? { shopName: resolvedLeaseShopName } : {}),
          ...rest,
        },
      });

      // Sync Shop Name (from lease or converted lead) to P-Unit's shopProfile
      if (resolvedLeaseShopName) {
        await tx.shopProfile.upsert({
          where: { unitId },
          create: {
            unitId,
            companyId,
            propertyId,
            brandName: resolvedLeaseShopName,
            shopNumber: unit.unit_number,
            tradeCategory: unit.zone || 'Other',
          },
          update: {
            brandName: resolvedLeaseShopName,
            ...(unit.zone ? { tradeCategory: unit.zone } : {}),
          },
        });
      }

      // paymentType / partialAmount — written via raw SQL
      const pt = paymentType || 'fully';
      const pa = partialAmount != null ? Number(partialAmount) : null;
      try {
        await tx.$executeRaw`UPDATE "leases" SET "payment_type" = ${pt}, "partial_amount" = ${pa} WHERE "id" = ${createdLease.id}::uuid`;
        (createdLease as any).paymentType = pt;
        (createdLease as any).partialAmount = pa;
      } catch (_e) {
        // Column doesn't exist yet (migration pending) — safe to ignore
      }

      // Create BillingSchedule records for each charge as 'draft'
      const remainingLightingQueue = [...resolvedLightingCharges];
      if (validLeaseCharges.length > 0) {
        await tx.billingSchedule.createMany({
          data: validLeaseCharges.map((c) => {
            const centers = centersByCtId.get(c.chargeTypeId);
            const matchedLightingIdx = remainingLightingQueue.findIndex((lc) => lc.chargeTypeId === c.chargeTypeId);
            const matchedLighting = matchedLightingIdx >= 0
              ? remainingLightingQueue.splice(matchedLightingIdx, 1)[0]
              : null;
            return {
              companyId,
              propertyId,
              unitId,
              tenantId,
              leaseId: createdLease.id,
              departmentCenterId: centers?.departmentCenterId ?? null,
              costCenterId: centers?.costCenterId ?? null,
              chargeTypeId: c.chargeTypeId,
              amount: c.amount,
              quantity: 1,
              currency: effectiveCurrency,
              billingCycle: rest.billingCycle || 'monthly',
              billingDay: rest.billingDay || 1,
              paymentDueDays: rest.paymentDueDays || 7,
              startDate: start,
              endDate: end,
              ...(matchedLighting ? { description: matchedLighting.description } : {}),
              createdBy,
              status: 'draft',   // hidden until lease activates
            };
          }),
        });
      }

      const missingLightingCharges = remainingLightingQueue;
      if (missingLightingCharges.length > 0) {
        await tx.billingSchedule.createMany({
          data: missingLightingCharges.map((lc) => ({
            companyId,
            propertyId,
            unitId,
            tenantId,
            leaseId: createdLease.id,
            departmentCenterId: lc.departmentCenterId,
            costCenterId: lc.costCenterId,
            chargeTypeId: lc.chargeTypeId,
            amount: lc.amount,
            quantity: 1,
            currency: effectiveCurrency,
            billingCycle: rest.billingCycle || 'monthly',
            billingDay: rest.billingDay || 1,
            paymentDueDays: rest.paymentDueDays || 7,
            startDate: start,
            endDate: end,
            description: lc.description,
            createdBy,
            status: 'draft',
          })),
        });
      }

      if (validLeaseCharges.length > 0 || missingLightingCharges.length > 0) {
        await setLeaseDraftScheduleType(createdLease.id, 'lease_activation', tx);
      }

      // Reserve the unit while it is available; never downgrade an already-occupied unit
      let statusChanged = false;
      if (unit.status === 'available') {
        await tx.unit.update({ where: { id: unitId }, data: { status: 'reserved' } });
        statusChanged = true;
      }

      return { lease: createdLease, unitStatusChanged: statusChanged };
    });

    if (unitStatusChanged) {
      await unitsService.invalidateStatsCache(propertyId);
    }

    webhookLeaseCreated(lease);
    return lease;
  }

  // ── Update (draft only) ───────────────────
  async update(id: string, companyId: string, dto: Record<string, unknown>) {
    const lease = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!lease) throw AppError.notFound('Lease');
    if (lease.status !== 'draft') throw new AppError(400, 'NOT_DRAFT', 'Only draft leases can be updated');

    const {
      startDate, endDate, handoverDate, leaseCharges,
      rentalAgreement: _legacyRentalAgreement,
      paymentType, partialAmount,
      contractStartDate, contractEndDate, shopName, companyName,
      renterName, renterAddress, renterSignedName, renterNirc, renterDate,
      customerAddress, customerSignedName, customerNirc, customerDate,
      ...rest
    } = dto as any;
    const agreementData = this.normalizeAgreementFields({
      contractStartDate, contractEndDate, shopName, companyName,
      renterName, renterAddress, renterSignedName, renterNirc, renterDate,
      customerAddress, customerSignedName, customerNirc, customerDate,
    });
    const start = startDate ? new Date(startDate) : new Date(lease.startDate);
    const end   = endDate   ? new Date(endDate)   : new Date(lease.endDate);
    if (end <= start) throw new AppError(400, 'INVALID_DATES', 'End date must be after start date');

    if (startDate !== undefined || endDate !== undefined) {
      const overlap = await prisma.lease.findFirst({
        where: {
          unitId: lease.unitId,
          id: { not: id },
          deletedAt: null,
          status: { in: ['draft', 'pending_approval', 'approved', 'active'] },
          startDate: { lt: end },
          endDate:   { gt: start },
        },
        select: { id: true, leaseNumber: true, status: true },
      });
      if (overlap) {
        const statusLabel = overlap.status.replace(/_/g, ' ');
        throw new AppError(
          409,
          'LEASE_OVERLAP',
          `Unit already has a ${statusLabel} lease (${overlap.leaseNumber}) overlapping these dates`,
          { conflictingLeaseId: overlap.id, conflictingLeaseNumber: overlap.leaseNumber },
        );
      }
    }

    // Currency is bound to the P-Unit's own Currency and set once at lease creation —
    // the client disables the field, this is the server-side backstop.
    delete rest.currency;

    const updated = await prisma.lease.update({
      where: { id },
      data: {
        ...rest,
        ...agreementData,
        ...(startDate ? { startDate: start } : {}),
        ...(endDate ? { endDate: end } : {}),
        // Convert handoverDate string → Date (or null to clear) so Prisma doesn't reject it
        ...(handoverDate !== undefined ? { handoverDate: handoverDate ? new Date(handoverDate) : null } : {}),
        leaseTermMonths: calcLeaseTermMonths(start, end),
      },
    });

    if (paymentType !== undefined || partialAmount !== undefined) {
      const pt = paymentType || 'fully';
      const pa = partialAmount != null ? Number(partialAmount) : null;
      try {
        await prisma.$executeRaw`UPDATE "leases" SET "payment_type" = ${pt}, "partial_amount" = ${pa} WHERE "id" = ${id}::uuid`;
      } catch (err) {
        logger.warn(`Failed to update lease payment_type/partial_amount for ${id}: ${(err as Error).message}`);
      }
    }

    // Replace billing schedule charges when provided
    if (Array.isArray(leaseCharges)) {
      // Delete all existing billing schedules linked to this lease
      await prisma.billingSchedule.deleteMany({ where: { leaseId: id } });

      // Re-create new ones using already-fetched lease values (no extra DB round trip)
      if (leaseCharges.length > 0) {
        const ctIds = leaseCharges.map((c: { chargeTypeId: string }) => c.chargeTypeId);
        const cts = await prisma.chargeType.findMany({
          where: { id: { in: ctIds } },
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
        const rentCtIds = new Set(
          cts
            .filter((ct) => {
              const code = (ct.code || '').trim().toUpperCase();
              const cat = (ct.category || '').trim().toLowerCase();
              return code === 'RENT' || cat === 'rent';
            })
            .map((ct) => ct.id),
        );
        const validLeaseCharges = leaseCharges.filter((c: { chargeTypeId: string }) => !rentCtIds.has(c.chargeTypeId));
        if (validLeaseCharges.length > 0) {
          const lightingMeters = await prisma.utilityMeter.findMany({
            where: { unitId: lease.unitId, isActive: true, meterType: 'lighting' },
            select: { meterType: true, meterSerialNo: true },
          });
          const lightingDescQueueByCtId = new Map<string, string[]>();
          for (const m of lightingMeters) {
            const lc = await metersService.resolveLightingMeterCharge(
              lease.unitId,
              lease.propertyId,
              companyId,
              m.meterType,
              m.meterSerialNo,
            );
            if (lc) {
              const list = lightingDescQueueByCtId.get(lc.chargeTypeId) ?? [];
              list.push(lc.description);
              lightingDescQueueByCtId.set(lc.chargeTypeId, list);
            }
          }
          const centersByCtId = await this.resolveChargeTypeCenters(companyId, lease.propertyId, cts);
          await prisma.billingSchedule.createMany({
            data: validLeaseCharges.map((c: { chargeTypeId: string; amount: number }) => {
              const centers = centersByCtId.get(c.chargeTypeId);
              const lightingDesc = lightingDescQueueByCtId.get(c.chargeTypeId)?.shift();
              return {
                companyId,
                propertyId: lease.propertyId,
                unitId: lease.unitId,
                tenantId: lease.tenantId,
                leaseId: id,
                departmentCenterId: centers?.departmentCenterId ?? null,
                costCenterId: centers?.costCenterId ?? null,
                chargeTypeId: c.chargeTypeId,
                amount: c.amount,
                quantity: 1,
                currency: lease.currency,
                billingCycle: lease.billingCycle,
                billingDay: lease.billingDay,
                paymentDueDays: lease.paymentDueDays,
                startDate: start,
                endDate: end,
                ...(lightingDesc ? { description: lightingDesc } : {}),
                status: 'draft',   // hidden until lease activates
              };
            }),
          });
          await setLeaseDraftScheduleType(id, 'lease_activation');
        }
      }
    } else {
      // Existing billing schedules carry their own copies of currency/billing
      // day/dates for invoice generation — keep them in sync with lease-level
      // edits (e.g. start date, billing day) even when charges aren't replaced.
      // Note: currency is intentionally excluded from updates (set once at creation).
      const scheduleUpdate: Record<string, unknown> = {};
      if (rest.billingCycle !== undefined)   scheduleUpdate.billingCycle = rest.billingCycle;
      if (rest.billingDay !== undefined)     scheduleUpdate.billingDay = rest.billingDay;
      if (rest.paymentDueDays !== undefined) scheduleUpdate.paymentDueDays = rest.paymentDueDays;
      if (endDate) scheduleUpdate.endDate = end;
      if (startDate) {
        scheduleUpdate.startDate = start;
      }

      if (Object.keys(scheduleUpdate).length > 0) {
        if (startDate) {
          const effectiveDay = Number(rest.billingDay ?? lease.billingDay) || 1;
          const openSchedules = await prisma.billingSchedule.findMany({
            where: { leaseId: id, status: { notIn: ['cancelled', 'completed'] } },
            select: { id: true, billingCycle: true },
          });
          const effectiveEnd = endDate ? end : (lease.endDate ? new Date(lease.endDate) : null);
          await Promise.all(
            openSchedules.map((s) => {
              const cycle = (rest.billingCycle as string) || s.billingCycle || 'monthly';
              const monthsToAdd = getBillingCycleMonths(cycle);
              const totalMonths = start.getUTCFullYear() * 12 + start.getUTCMonth() + monthsToAdd;
              const targetYear = Math.floor(totalMonths / 12);
              const targetMonth = totalMonths % 12;
              const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
              const computedNext = new Date(Date.UTC(targetYear, targetMonth, Math.min(effectiveDay, maxDay)));
              const nextBillingDate = cycle !== 'monthly' && effectiveEnd && computedNext > effectiveEnd
                ? effectiveEnd
                : computedNext;
              return prisma.billingSchedule.update({
                where: { id: s.id },
                data: { ...scheduleUpdate, nextBillingDate },
              });
            }),
          );
        } else {
          await prisma.billingSchedule.updateMany({ where: { leaseId: id }, data: scheduleUpdate });
        }
      }
    }

    return updated;
  }

  private async resolveChargeTypeCenters(
    companyId: string,
    propertyId: string | null | undefined,
    cts: Array<{
      id: string;
      glAccountCode?: string | null;
      departmentCenterId?: string | null;
      costCenterId?: string | null;
    }>,
  ): Promise<Map<string, { departmentCenterId: string | null; costCenterId: string | null }>> {
    const result = new Map<string, { departmentCenterId: string | null; costCenterId: string | null }>();
    const codesToLookup = new Set<string>();

    for (const ct of cts) {
      if (ct.departmentCenterId || ct.costCenterId) {
        result.set(ct.id, {
          departmentCenterId: ct.departmentCenterId ?? null,
          costCenterId: ct.costCenterId ?? null,
        });
      } else if (ct.glAccountCode?.trim()) {
        codesToLookup.add(ct.glAccountCode.trim());
      } else {
        result.set(ct.id, { departmentCenterId: null, costCenterId: null });
      }
    }

    if (codesToLookup.size > 0) {
      const glAccounts = await prisma.glAccount.findMany({
        where: {
          companyId,
          code: { in: Array.from(codesToLookup) },
          isActive: true,
          ...(propertyId ? { OR: [{ propertyId }, { propertyId: null }] } : {}),
        },
        select: {
          code: true,
          propertyId: true,
          departmentCenterId: true,
          costCenterId: true,
        },
      });

      for (const ct of cts) {
        if (result.has(ct.id)) continue;
        const code = ct.glAccountCode?.trim();
        const matches = code ? glAccounts.filter((a) => a.code === code) : [];
        const propMatch = propertyId ? matches.find((a) => a.propertyId === propertyId) : undefined;
        const chosen = propMatch || matches[0];
        result.set(ct.id, {
          departmentCenterId: chosen?.departmentCenterId ?? null,
          costCenterId: chosen?.costCenterId ?? null,
        });
      }
    }

    return result;
  }

  // ── Soft delete ──────────────────────────
  async delete(id: string, companyId: string) {
    const lease = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!lease) throw AppError.notFound('Lease');
    if (lease.status === 'active') throw new AppError(409, 'ACTIVE_LEASE', 'Cannot delete an active lease. Terminate first.');

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "units" WHERE "id" = ${lease.unitId}::uuid FOR UPDATE`;

      await tx.lease.update({ where: { id }, data: { deletedAt: new Date() } });

      // Cancel any draft/pending billing schedules attached to this deleted lease
      await tx.billingSchedule.updateMany({
        where: { leaseId: id, status: { in: ['draft', 'active', 'confirmed', 'paused'] } },
        data: { status: 'cancelled', nextBillingDate: null },
      });

      // Recompute unit status from remaining non-deleted leases so the room isn't stuck in 'reserved'
      const remaining = await tx.lease.findMany({
        where: {
          unitId: lease.unitId,
          deletedAt: null,
          status: { in: ['active', 'approved', 'pending_approval', 'draft'] },
        },
        select: { status: true, handoverDate: true, startDate: true },
      });

      let nextUnitStatus: 'occupied' | 'reserved' | 'available' = 'available';
      if (remaining.length > 0) {
        const now = new Date();
        const hasOccupiedActive = remaining.some((l) => {
          if (l.status !== 'active') return false;
          const effectiveHandover = l.handoverDate ? new Date(l.handoverDate) : new Date(l.startDate);
          return effectiveHandover <= now;
        });
        nextUnitStatus = hasOccupiedActive ? 'occupied' : 'reserved';
      }

      await tx.unit.update({
        where: { id: lease.unitId },
        data: { status: nextUnitStatus },
      });
    });

    await unitsService.invalidateStatsCache(lease.propertyId);
  }
}

export const leasesService = new LeasesService();
