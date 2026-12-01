import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { sequenceService } from '../../../common/sequence.service';
import { calcLeaseTermMonths, daysUntilExpiry } from './helpers';
import { webhookLeaseCreated } from '../../../common/webhookHooks';
import { unitsService, metersService } from '../../units/units.service';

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
    status?: string; floorNumber?: number; expiringWithinDays?: number; page?: number; limit?: number;
  }) {
    const { search, propertyId, unitId, tenantId, status, floorNumber, expiringWithinDays, page = 1, limit = 20 } = query;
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

    const [raw, total] = await Promise.all([
      prisma.lease.findMany({
        where,
        select: {
          id: true, leaseNumber: true, status: true,
          startDate: true, endDate: true, leaseTermMonths: true,
          rentAmount: true, currency: true, billingCycle: true, securityDeposit: true,
          esignStatus: true, createdAt: true,
          unit:     { select: { id: true, unitNumber: true, unitType: true, areaSqft: true, floorNumber: true, floorLabel: true, status: true, shopProfile: { select: { brandName: true } } } },
          property: { select: { id: true, name: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true } },
          tenant:   { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true, email: true, mobile: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.lease.count({ where }),
    ]);

    const raShopByLeaseId = new Map<string, string>();
    if (raw.length > 0) {
      try {
        const raRows = await prisma.$queryRaw<Array<{ id: string; rental_agreement: any }>>`
          SELECT "id"::text AS "id", "rental_agreement"
          FROM "leases"
          WHERE "company_id" = ${companyId}::uuid AND "deleted_at" IS NULL
        `;
        for (const row of raRows) {
          const sn = typeof row.rental_agreement?.shopName === 'string' ? row.rental_agreement.shopName.trim() : '';
          if (sn) raShopByLeaseId.set(row.id, sn);
        }
      } catch {
        // Ignore if rental_agreement column is unavailable
      }
    }

    const data = raw.map((l) => ({
      ...l,
      shopName: raShopByLeaseId.get(l.id) || l.unit?.shopProfile?.brandName || null,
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
      },
    });
    if (!lease) throw AppError.notFound('Lease');

    const tenant = lease.tenant;
    const { billingSchedules, ...leaseRest } = lease as any;
    const nonRentLeaseCharges = (billingSchedules || [])
      .filter((s: any) => {
        const code = (s.chargeType?.code || '').trim().toUpperCase();
        const cat = (s.chargeType?.category || '').trim().toLowerCase();
        const name = (s.chargeType?.name || '').trim().toLowerCase();
        const desc = (s.description || '').trim().toLowerCase();
        if (code === 'RENT' || code === 'SECURITY_DEPOSIT') return false;
        if (cat === 'rent') return false;
        if (name === 'security deposit' || desc.startsWith('security deposit')) return false;
        return true;
      })
      .map(({ description: _desc, ...rest }: any) => rest);

    // rental_agreement, payment_type, partial_amount are read via raw SQL so they
    // work even if the generated Prisma client predates the columns.
    const extraRows = await prisma.$queryRaw<Array<{ rental_agreement: unknown; payment_type: string | null; partial_amount: any }>>`
      SELECT "rental_agreement", "payment_type", "partial_amount" FROM "leases" WHERE "id" = ${id}::uuid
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
        loiDetails: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    const leadShopName = (convertedLead?.loiDetails as any)?.shopName
      || convertedLead?.companyName
      || null;

    const raObject = (extraRows[0]?.rental_agreement as Record<string, unknown>) || {};
    const resolvedShopName = (raObject.shopName as string) || leadShopName || null;

    return {
      ...leaseRest,
      paymentType: extraRows[0]?.payment_type ?? 'fully',
      partialAmount: extraRows[0]?.partial_amount != null ? Number(extraRows[0].partial_amount) : null,
      unit: {
        ...lease.unit,
        areaSqft: lease.unit.areaSqft != null ? Number(lease.unit.areaSqft) : null,
        floorLabel: floorSetup?.floorLabel ?? (lease.unit as any).floorLabel ?? null,
      },
      rentalAgreement: Object.keys(raObject).length > 0 || resolvedShopName ? { ...raObject, shopName: resolvedShopName } : null,
      shopName: resolvedShopName,
      tenant: { ...tenant, displayName: tenant.tenantType === 'company' ? tenant.companyName : `${tenant.firstName || ''} ${tenant.lastName || ''}`.trim() },
      daysUntilExpiry: daysUntilExpiry(lease.endDate),
      leaseCharges: nonRentLeaseCharges,
    };
  }

  // ── Create ────────────────────────────────
  async create(companyId: string, dto: Record<string, unknown>, createdBy: string) {
    const { propertyId, unitId, tenantId, startDate, endDate, templateId, leaseCharges, rentalAgreement, handoverDate, paymentType, partialAmount, ...rest } = dto as any;

    // Validations
    const unit   = await prisma.unit.findFirst({ where: { id: unitId, propertyId } });
    if (!unit) throw new AppError(400, 'INVALID_UNIT', 'Unit not found in property');
    if (!['available', 'reserved'].includes(unit.status)) throw new AppError(409, 'UNIT_NOT_AVAILABLE', `Unit status is '${unit.status}' — must be available or reserved`);

    // Currency is bound to the P-Unit's own Currency, not chosen per-lease — the client
    // disables the field and pre-fills it from the unit, this is the server-side backstop.
    if (unit.currency) rest.currency = unit.currency;

    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, companyId } });
    if (!tenant) throw new AppError(400, 'INVALID_TENANT', 'Tenant not found');
    if (tenant.isBlacklisted) throw new AppError(403, 'TENANT_BLACKLISTED', 'Cannot create lease for blacklisted tenant');

    // Overlap check: ensure the [start, end] range doesn't intersect an existing active lease on the unit
    const overlap = await prisma.lease.findFirst({
      where: {
        unitId,
        deletedAt: null,
        status: { in: ['active', 'approved', 'pending_approval'] },
        startDate: { lt: new Date(endDate as string) },
        endDate:   { gt: new Date(startDate as string) },
      },
    });
    if (overlap) throw new AppError(409, 'LEASE_OVERLAP', 'Unit already has an active or approved lease overlapping these dates', { conflictingLeaseId: overlap.id });

    const start = new Date(startDate);
    const end   = new Date(endDate);
    if (end <= start) throw new AppError(400, 'INVALID_DATES', 'End date must be after start date');

    // Load template clauses if provided
    let templateClauses: unknown[] = [];
    if (templateId) {
      const tmpl = await prisma.leaseTemplate.findFirst({ where: { id: templateId, companyId } });
      if (tmpl) templateClauses = tmpl.clauses as unknown[];
    }

    const currencyRate = rest.currency ? await this.latestCurrencyRate(companyId, propertyId, rest.currency) : null;
    const leaseNumber = await sequenceService.next(companyId, 'lease', { propertyId });

    const lease = await prisma.lease.create({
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
        ...rest,
      },
    });

    // Rental agreement lives in a JSONB column written via raw SQL so it does
    // not depend on the generated Prisma client knowing the field.
    if (rentalAgreement) {
      await prisma.$executeRaw`UPDATE "leases" SET "rental_agreement" = ${JSON.stringify(rentalAgreement)}::jsonb WHERE "id" = ${lease.id}::uuid`;
    }

    // Sync Shop Name from rentalAgreement (or converted lead) to P-Unit's shopProfile
    let resolvedLeaseShopName = typeof rentalAgreement?.shopName === 'string' ? rentalAgreement.shopName.trim() : '';
    if (!resolvedLeaseShopName && tenantId) {
      const convertedLead = await prisma.lead.findFirst({
        where: { companyId, convertedTenantId: tenantId, deletedAt: null },
        select: { companyName: true, loiDetails: true },
        orderBy: { updatedAt: 'desc' },
      });
      resolvedLeaseShopName = ((convertedLead?.loiDetails as any)?.shopName || convertedLead?.companyName || '').trim();
    }
    if (resolvedLeaseShopName) {
      await prisma.shopProfile.upsert({
        where: { unitId },
        create: {
          unitId,
          companyId,
          propertyId,
          brandName: resolvedLeaseShopName,
          shopNumber: unit.unitNumber,
          tradeCategory: unit.zone || 'Other',
        },
        update: {
          brandName: resolvedLeaseShopName,
          ...(unit.zone ? { tradeCategory: unit.zone } : {}),
        },
      });
    }

    // paymentType / partialAmount — written via raw SQL so they work even if
    // the Prisma client was generated before the migration ran.
    const pt = paymentType || 'fully';
    const pa = partialAmount != null ? Number(partialAmount) : null;
    try {
      await prisma.$executeRaw`UPDATE "leases" SET "payment_type" = ${pt}, "partial_amount" = ${pa} WHERE "id" = ${lease.id}::uuid`;
      (lease as any).paymentType = pt;
      (lease as any).partialAmount = pa;
    } catch (_e) {
      // Column doesn't exist yet (migration pending) — safe to ignore
    }

    // Resolve any active Lighting Meter on this unit so its charge is automatically
    // included in Lease's Charges (as a 'draft' BillingSchedule tagged 'Lighting Meter').
    const lightingMeters = await prisma.utilityMeter.findMany({
      where: { unitId, isActive: true, meterType: 'lighting' },
      select: { meterType: true, meterSerialNo: true },
    });
    const resolvedLightingCharges: Array<{
      chargeTypeId: string;
      amount: number;
      departmentCenterId: string | null;
      costCenterId: string | null;
    }> = [];
    const seenLightingCtIds = new Set<string>();
    for (const m of lightingMeters) {
      const lc = await metersService.resolveLightingMeterCharge(
        unitId,
        propertyId,
        companyId,
        m.meterType,
        m.meterSerialNo,
      );
      if (lc && !seenLightingCtIds.has(lc.chargeTypeId)) {
        seenLightingCtIds.add(lc.chargeTypeId);
        resolvedLightingCharges.push(lc);
      }
    }

    // Create BillingSchedule records for each charge as 'draft'.
    // They stay hidden from the Billing Schedules list until the lease is activated,
    // at which point updateChargeSchedulesFromLease promotes them to 'active'.
    const createdChargeTypeIds = new Set<string>();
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
      const validLeaseCharges = leaseCharges.filter((c: { chargeTypeId: string }) => !rentCtIds.has(c.chargeTypeId));
      if (validLeaseCharges.length > 0) {
        const centersByCtId = await this.resolveChargeTypeCenters(companyId, propertyId, cts);
        await prisma.billingSchedule.createMany({
          data: validLeaseCharges.map((c: { chargeTypeId: string; amount: number }) => {
            createdChargeTypeIds.add(c.chargeTypeId);
            const centers = centersByCtId.get(c.chargeTypeId);
            return {
              companyId,
              propertyId,
              unitId,
              tenantId,
              leaseId: lease.id,
              departmentCenterId: centers?.departmentCenterId ?? null,
              costCenterId: centers?.costCenterId ?? null,
              chargeTypeId: c.chargeTypeId,
              amount: c.amount,
              quantity: 1,
              currency: rest.currency || 'USD',
              billingCycle: rest.billingCycle || 'monthly',
              billingDay: rest.billingDay || 1,
              paymentDueDays: rest.paymentDueDays || 7,
              startDate: start,
              endDate: end,
              ...(seenLightingCtIds.has(c.chargeTypeId) ? { description: 'Lighting Meter' } : {}),
              createdBy,
              status: 'draft',   // hidden until lease activates
            };
          }),
        });
      }
    }

    const missingLightingCharges = resolvedLightingCharges.filter((lc) => !createdChargeTypeIds.has(lc.chargeTypeId));
    if (missingLightingCharges.length > 0) {
      await prisma.billingSchedule.createMany({
        data: missingLightingCharges.map((lc) => ({
          companyId,
          propertyId,
          unitId,
          tenantId,
          leaseId: lease.id,
          departmentCenterId: lc.departmentCenterId,
          costCenterId: lc.costCenterId,
          chargeTypeId: lc.chargeTypeId,
          amount: lc.amount,
          quantity: 1,
          currency: rest.currency || 'USD',
          billingCycle: rest.billingCycle || 'monthly',
          billingDay: rest.billingDay || 1,
          paymentDueDays: rest.paymentDueDays || 7,
          startDate: start,
          endDate: end,
          description: 'Lighting Meter',
          createdBy,
          status: 'draft',
        })),
      });
    }

    // A lease reserves its unit as soon as it exists (draft), and stays
    // reserved through pending_approval/approved until activate()/terminate()
    // move it to occupied/available.
    if (unit.status !== 'reserved') {
      await prisma.unit.update({ where: { id: unitId }, data: { status: 'reserved' } });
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

    const { startDate, endDate, handoverDate, leaseCharges, rentalAgreement, paymentType, partialAmount, ...rest } = dto as any;
    const start = startDate ? new Date(startDate) : new Date(lease.startDate);
    const end   = endDate   ? new Date(endDate)   : new Date(lease.endDate);
    if (end <= start) throw new AppError(400, 'INVALID_DATES', 'End date must be after start date');

    // Currency is bound to the P-Unit's own Currency and set once at lease creation —
    // the client disables the field, this is the server-side backstop.
    delete rest.currency;

    const updated = await prisma.lease.update({
      where: { id },
      data: {
        ...rest,
        ...(startDate ? { startDate: start } : {}),
        ...(endDate ? { endDate: end } : {}),
        // Convert handoverDate string → Date (or null to clear) so Prisma doesn't reject it
        ...(handoverDate !== undefined ? { handoverDate: handoverDate ? new Date(handoverDate) : null } : {}),
        leaseTermMonths: calcLeaseTermMonths(start, end),
      },
    });

    // Rental agreement JSONB written via raw SQL (see create()).
    if (rentalAgreement !== undefined) {
      await prisma.$executeRaw`UPDATE "leases" SET "rental_agreement" = ${JSON.stringify(rentalAgreement)}::jsonb WHERE "id" = ${id}::uuid`;
    }

    if (paymentType !== undefined || partialAmount !== undefined) {
      const pt = paymentType || 'fully';
      const pa = partialAmount != null ? Number(partialAmount) : null;
      try {
        await prisma.$executeRaw`UPDATE "leases" SET "payment_type" = ${pt}, "partial_amount" = ${pa} WHERE "id" = ${id}::uuid`;
      } catch (_e) {}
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
          const lightingCtIds = new Set<string>();
          for (const m of lightingMeters) {
            const lc = await metersService.resolveLightingMeterCharge(
              lease.unitId,
              lease.propertyId,
              companyId,
              m.meterType,
              m.meterSerialNo,
            );
            if (lc) lightingCtIds.add(lc.chargeTypeId);
          }
          const centersByCtId = await this.resolveChargeTypeCenters(companyId, lease.propertyId, cts);
          await prisma.billingSchedule.createMany({
            data: validLeaseCharges.map((c: { chargeTypeId: string; amount: number }) => {
              const centers = centersByCtId.get(c.chargeTypeId);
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
                ...(lightingCtIds.has(c.chargeTypeId) ? { description: 'Lighting Meter' } : {}),
                status: 'draft',   // hidden until lease activates
              };
            }),
          });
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
        scheduleUpdate.nextBillingDate = start;
      }

      if (Object.keys(scheduleUpdate).length > 0) {
        await prisma.billingSchedule.updateMany({ where: { leaseId: id }, data: scheduleUpdate });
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
    await prisma.lease.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}

export const leasesService = new LeasesService();
