import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { paymentGatewayService } from '../banking/paymentGateway.service';
import { KycService } from '../tenants/tenants.service';
import { signPhotoUrls, toSignedPrivateFileUrl } from '../../common/privateFiles';
import { sequenceService, extractTrailingSequenceNumber } from '../../common/sequence.service';

class PortalService {
  /**
   * Resolve active resident + all active leased units for multi-unit tenants,
   * selecting the requested unitId when valid or falling back to the primary resident unit.
   */
  private async resolvePortalUnitContext(companyId: string, userId: string, requestedUnitId?: string) {
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
      include: {
        unit: {
          include: {
            property: {
              include: { contacts: true },
            },
          },
        },
        lease: true,
      },
    });

    if (!resident) {
      throw AppError.notFound('No active residence found for this user');
    }

    const activeLeases = resident.tenantId
      ? await prisma.lease.findMany({
          where: {
            companyId,
            tenantId: resident.tenantId,
            status: { in: ['active', 'expiring_soon', 'renewed'] },
            deletedAt: null,
          },
          include: {
            unit: {
              include: {
                property: {
                  include: { contacts: true },
                },
              },
            },
          },
          orderBy: { startDate: 'desc' },
        })
      : [];

    type UnitOption = {
      unitId: string;
      unitNumber: string;
      unitType: string;
      floorNumber: number | null;
      propertyId: string;
      propertyName: string;
      leaseId: string | null;
      leaseNumber: string | null;
      leaseStatus: string | null;
      unitRecord: typeof resident.unit;
      leaseRecord: typeof resident.lease;
    };

    const byUnitId = new Map<string, UnitOption>();
    for (const l of activeLeases) {
      if (!l.unit || byUnitId.has(l.unitId)) continue;
      byUnitId.set(l.unitId, {
        unitId: l.unit.id,
        unitNumber: l.unit.unitNumber,
        unitType: l.unit.unitType,
        floorNumber: l.unit.floorNumber,
        propertyId: l.unit.property.id,
        propertyName: l.unit.property.name,
        leaseId: l.id,
        leaseNumber: l.leaseNumber,
        leaseStatus: l.status,
        unitRecord: l.unit,
        leaseRecord: l,
      });
    }

    if (!byUnitId.has(resident.unit.id)) {
      byUnitId.set(resident.unit.id, {
        unitId: resident.unit.id,
        unitNumber: resident.unit.unitNumber,
        unitType: resident.unit.unitType,
        floorNumber: resident.unit.floorNumber,
        propertyId: resident.unit.property.id,
        propertyName: resident.unit.property.name,
        leaseId: resident.lease?.id ?? resident.leaseId ?? null,
        leaseNumber: resident.lease?.leaseNumber ?? null,
        leaseStatus: resident.lease?.status ?? null,
        unitRecord: resident.unit,
        leaseRecord: resident.lease,
      });
    }

    const units = Array.from(byUnitId.values());
    const selected =
      (requestedUnitId && byUnitId.get(requestedUnitId)) ||
      byUnitId.get(resident.unit.id) ||
      units[0]!;

    return {
      resident,
      selected,
      units,
      isFilteredByUnit: Boolean(requestedUnitId && byUnitId.has(requestedUnitId)),
    };
  }

  /**
   * Get full dashboard data for a portal user (supports optional unitId for multi-unit tenants).
   */
  async getDashboardData(companyId: string, userId: string, requestedUnitId?: string) {
    const { resident, selected, units, isFilteredByUnit } = await this.resolvePortalUnitContext(
      companyId,
      userId,
      requestedUnitId,
    );
    const activeUnit = selected.unitRecord;
    const activeLease = selected.leaseRecord;

    const [invoiceSummary, openTickets, recentAnnouncements, quickActions] = await Promise.all([
      this.getInvoiceSummary(companyId, resident.tenantId, isFilteredByUnit ? selected.leaseId : null),
      this.getOpenTickets(companyId, activeUnit.id),
      this.getRecentAnnouncements(companyId, activeUnit.property.id),
      prisma.portalQuickAction.findMany({
        where: { companyId, propertyId: activeUnit.property.id, isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, label: true, icon: true, actionType: true, actionUrl: true, sortOrder: true },
      }),
    ]);

    // Calculate days until lease expiry
    let daysUntilExpiry: number | null = null;
    if (activeLease?.endDate) {
      const now = new Date();
      const end = new Date(activeLease.endDate);
      daysUntilExpiry = Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    }

    return {
      resident: {
        id: resident.id,
        firstName: resident.firstName,
        lastName: resident.lastName,
        avatarUrl: resident.avatarUrl,
        residentType: resident.residentType,
      },
      unit: {
        id: activeUnit.id,
        unitNumber: activeUnit.unitNumber,
        unitType: activeUnit.unitType,
        floorNumber: activeUnit.floorNumber,
      },
      units: units.map((u) => ({
        unitId: u.unitId,
        unitNumber: u.unitNumber,
        unitType: u.unitType,
        floorNumber: u.floorNumber,
        propertyId: u.propertyId,
        propertyName: u.propertyName,
        leaseId: u.leaseId,
        leaseNumber: u.leaseNumber,
        leaseStatus: u.leaseStatus,
      })),
      property: {
        id: activeUnit.property.id,
        name: activeUnit.property.name,
        address: [
          activeUnit.property.addressLine1,
          activeUnit.property.city,
          activeUnit.property.state,
        ].filter(Boolean).join(', '),
        coverImageUrl: activeUnit.property.coverImageUrl,
        contacts: activeUnit.property.contacts?.map((c: any) => ({
          role: c.role,
          name: c.name,
          phone: c.phone,
        })) || [],
      },
      lease: activeLease ? {
        id: activeLease.id,
        leaseNumber: activeLease.leaseNumber,
        startDate: activeLease.startDate,
        endDate: activeLease.endDate,
        rentAmount: activeLease.rentAmount,
        currency: activeLease.currency,
        daysUntilExpiry,
        status: activeLease.status,
      } : null,
      invoiceSummary,
      openTickets,
      recentAnnouncements,
      quickActions,
      branding: (() => {
        const s = (activeUnit.property as any).settings || {};
        const p = s.portal || {};
        return {
          portalTitle: p.portalTitle || null,
          logoUrl: p.logoUrl || null,
          primaryColor: p.primaryColor || null,
          accentColor: p.accentColor || null,
          welcomeMessage: p.welcomeMessage || null,
          supportEmail: p.supportEmail || null,
          supportPhone: p.supportPhone || null,
          showOnlinePayment: p.showOnlinePayment !== false,
          showMaintenance: p.showMaintenance !== false,
          showShop: p.showShop !== false,
          showVisitors: p.showVisitors !== false,
          showCommunity: p.showCommunity !== false,
          showBookings: p.showBookings !== false,
          showMoveRequests: p.showMoveRequests !== false,
          showResidents: p.showResidents !== false,
          showKyc: p.showKyc !== false,
        };
      })(),
    };
  }

  private async getInvoiceSummary(companyId: string, tenantId: string | null, leaseId?: string | null) {
    if (!tenantId) return { outstanding: 0, overdueCount: 0, paidThisMonth: 0, nextDueDate: null };

    const result = leaseId
      ? await prisma.$queryRaw<any[]>`
          SELECT
            COALESCE(SUM(GREATEST(COALESCE(total_amount, 0) - COALESCE(paid_amount, 0), 0)) FILTER (WHERE status IN ('issued','sent','overdue','partially_paid')), 0) AS outstanding,
            COUNT(*) FILTER (WHERE status = 'overdue') AS overdue_count,
            COALESCE(SUM(paid_amount) FILTER (WHERE status IN ('paid','partially_paid') AND invoice_date >= date_trunc('month', NOW())), 0) AS paid_this_month,
            MIN(due_date) FILTER (WHERE status IN ('issued','sent','partially_paid')) AS next_due_date
          FROM invoices
          WHERE tenant_id = ${tenantId}::uuid AND company_id = ${companyId}::uuid AND lease_id = ${leaseId}::uuid
        `
      : await prisma.$queryRaw<any[]>`
          SELECT
            COALESCE(SUM(GREATEST(COALESCE(total_amount, 0) - COALESCE(paid_amount, 0), 0)) FILTER (WHERE status IN ('issued','sent','overdue','partially_paid')), 0) AS outstanding,
            COUNT(*) FILTER (WHERE status = 'overdue') AS overdue_count,
            COALESCE(SUM(paid_amount) FILTER (WHERE status IN ('paid','partially_paid') AND invoice_date >= date_trunc('month', NOW())), 0) AS paid_this_month,
            MIN(due_date) FILTER (WHERE status IN ('issued','sent','partially_paid')) AS next_due_date
          FROM invoices
          WHERE tenant_id = ${tenantId}::uuid AND company_id = ${companyId}::uuid
        `;

    const row = result[0] || {};
    return {
      outstanding: Number(row.outstanding || 0),
      overdueCount: Number(row.overdue_count || 0),
      paidThisMonth: Number(row.paid_this_month || 0),
      nextDueDate: row.next_due_date || null,
    };
  }

  private async getOpenTickets(companyId: string, unitId: string) {
    return prisma.maintenanceTicket.findMany({
      where: {
        companyId,
        unitId,
        status: { in: ['open', 'in_progress', 'assigned', 'on_hold'] },
        deletedAt: null,
      },
      select: {
        id: true,
        ticketNumber: true,
        title: true,
        status: true,
        priority: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
  }

  private async getRecentAnnouncements(_companyId: string, _propertyId: string) {
    // Announcements are a placeholder — return empty for now
    // In a full implementation, this would query a property announcements table
    return [];
  }

  /**
   * Get paginated invoices for the portal user's tenant account (optionally filtered by unitId).
   */
  async getInvoices(companyId: string, userId: string, filters: {
    status?: string; page?: number; limit?: number; unitId?: string;
  }) {
    const { resident, selected, isFilteredByUnit } = await this.resolvePortalUnitContext(
      companyId,
      userId,
      filters.unitId,
    );
    if (!resident.tenantId) throw AppError.notFound('No tenant account linked');

    const { page = 1, limit = 10 } = filters;
    const where: any = {
      companyId,
      tenantId: resident.tenantId,
    };
    if (isFilteredByUnit && selected.leaseId) {
      where.leaseId = selected.leaseId;
    }
    if (filters.status) {
      where.status = { in: filters.status.split(',') };
    }

    const [data, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          lines: {
            select: { description: true, amount: true },
          },
        },
        orderBy: { invoiceDate: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.invoice.count({ where }),
    ]);

    return { data, meta: { total, page, limit } };
  }

  /**
   * Get payment / receipt history for the portal user.
   */
  async getPaymentHistory(companyId: string, userId: string) {
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) throw AppError.notFound('No tenant account linked');

    const receipts = await prisma.receipt.findMany({
      where: {
        companyId,
        tenantId: resident.tenantId,
        status: { not: 'reversed' },
      },
      include: {
        allocations: {
          include: {
            invoice: { select: { invoiceNumber: true } },
          },
        },
      },
      orderBy: { receiptDate: 'desc' },
      take: 50,
    });

    return receipts.map((r: any) => ({
      id: r.id,
      receiptNumber: r.receiptNumber,
      receiptDate: r.receiptDate,
      amount: r.amount,
      currency: r.currency,
      paymentMethod: r.paymentMethod,
      allocations: r.allocations?.map((a: any) => ({
        invoiceNumber: a.invoice?.invoiceNumber,
        amount: a.amount,
      })) || [],
    }));
  }

  /**
   * Get current active lease detail for portal user (supports optional unitId for multi-unit tenants).
   */
  async getLeaseDetail(companyId: string, userId: string, unitId?: string) {
    const { selected } = await this.resolvePortalUnitContext(companyId, userId, unitId);
    if (!selected.leaseId) throw AppError.notFound('No active lease found');

    const lease = await prisma.lease.findFirst({
      where: { id: selected.leaseId, companyId },
      include: {
        escalationSchedule: { orderBy: { effectiveDate: 'asc' } },
        property: { select: { name: true, code: true } },
        unit: { select: { unitNumber: true } },
      },
    });

    if (!lease) throw AppError.notFound('Lease');
    return {
      ...lease,
      leaseDocumentUrl: toSignedPrivateFileUrl(lease.leaseDocumentUrl, companyId),
    };
  }

  /**
   * Get documents linked to the portal user's lease (supports optional unitId).
   */
  async getLeaseDocuments(companyId: string, userId: string, unitId?: string) {
    const { selected } = await this.resolvePortalUnitContext(companyId, userId, unitId);
    if (!selected.leaseId) return [];

    // Get documents linked to this lease via entityType/entityId
    const documents = await prisma.document.findMany({
      where: {
        companyId,
        entityType: 'lease',
        entityId: selected.leaseId,
      },
      select: {
        id: true,
        originalFilename: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return documents;
  }

  /**
   * Get maintenance tickets for portal user's selected unit (or all their units when unfiltered).
   */
  async getMaintenanceTickets(companyId: string, userId: string, unitId?: string) {
    const { selected, units, isFilteredByUnit } = await this.resolvePortalUnitContext(companyId, userId, unitId);
    const unitIds = isFilteredByUnit ? [selected.unitId] : units.map((u) => u.unitId);

    const tickets = await prisma.maintenanceTicket.findMany({
      where: {
        companyId,
        unitId: { in: unitIds },
        deletedAt: null,
      },
      include: {
        category: { select: { name: true, icon: true } },
        photos: { select: { id: true, url: true, photoType: true }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return tickets.map((t) => ({
      ...t,
      photos: signPhotoUrls(t.photos, companyId),
    }));
  }

  /**
   * Get single maintenance ticket detail.
   */
  async getMaintenanceTicketById(companyId: string, userId: string, ticketId: string) {
    const { units } = await this.resolvePortalUnitContext(companyId, userId);
    const unitIds = units.map((u) => u.unitId);

    const ticket = await prisma.maintenanceTicket.findFirst({
      where: {
        id: ticketId,
        companyId,
        unitId: { in: unitIds },
        deletedAt: null,
      },
      include: {
        category: true,
        photos: true,
        workOrders: {
          select: {
            id: true,
            woNumber: true,
            status: true,
            scheduledStart: true,
            actualEnd: true,
            description: true,
          },
        },
      },
    });

    if (!ticket) throw AppError.notFound('Maintenance ticket');
    return {
      ...ticket,
      photos: signPhotoUrls(ticket.photos, companyId),
    };
  }

  /**
   * Submit a new maintenance request from the portal (supports optional unitId for multi-unit tenants).
   */
  async submitMaintenanceRequest(companyId: string, userId: string, data: {
    title: string;
    description: string;
    categoryId?: string;
    priority?: string;
    locationDetail?: string;
    requiresAccess?: boolean;
    preferredAccessTime?: string;
    unitId?: string;
  }) {
    const { resident, selected } = await this.resolvePortalUnitContext(companyId, userId, data.unitId);

    // Generate ticket number atomically (shared sequence with staff TicketsService)
    const year = new Date().getFullYear();
    const prefix = `TKT-${year}-`;
    const ticketNumber = await sequenceService.nextFormatted(companyId, `maintenance_ticket:${year}`, {
      prefix,
      padLength: 5,
      seedFloor: async () => {
        const [lastByNum, lastByCreated] = await Promise.all([
          prisma.maintenanceTicket.findFirst({
            where: { companyId, ticketNumber: { startsWith: prefix } },
            orderBy: { ticketNumber: 'desc' },
            select: { ticketNumber: true },
          }),
          prisma.maintenanceTicket.findFirst({
            where: { companyId, ticketNumber: { startsWith: prefix } },
            orderBy: { createdAt: 'desc' },
            select: { ticketNumber: true },
          }),
        ]);
        return Math.max(
          extractTrailingSequenceNumber(lastByNum?.ticketNumber, prefix),
          extractTrailingSequenceNumber(lastByCreated?.ticketNumber, prefix),
        );
      },
    });

    // Resolve categoryId — if not provided, use first company category
    let resolvedCategoryId = data.categoryId;
    if (!resolvedCategoryId) {
      const defaultCat = await prisma.maintenanceCategory.findFirst({
        where: { companyId },
        orderBy: { sortOrder: 'asc' },
        select: { id: true },
      });
      if (!defaultCat) throw AppError.validation('No maintenance categories configured. Please contact management.');
      resolvedCategoryId = defaultCat.id;
    }

    const ticket = await prisma.maintenanceTicket.create({
      data: {
        companyId,
        propertyId: selected.propertyId,
        unitId: selected.unitId,
        ticketNumber,
        title: data.title,
        description: data.description,
        categoryId: resolvedCategoryId,
        priority: data.priority || 'P3',
        source: 'tenant',
        status: 'open',
        locationDetail: data.locationDetail || undefined,
        reportedByTenantId: resident.tenantId || undefined,
        reportedByUserId: userId,
      },
    });

    return ticket;
  }

  /**
   * Rate a resolved maintenance ticket.
   */
  async rateTicket(companyId: string, userId: string, ticketId: string, data: {
    rating: number; comment?: string;
  }) {
    const resident = await this.getActiveResident(companyId, userId);

    const ticket = await prisma.maintenanceTicket.findFirst({
      where: {
        id: ticketId,
        companyId,
        unitId: resident.unitId,
        status: { in: ['resolved', 'closed'] },
        deletedAt: null,
      },
    });

    if (!ticket) throw AppError.notFound('Resolved ticket');

    return prisma.maintenanceTicket.update({
      where: { id: ticketId },
      data: {
        rating: data.rating,
        ratingComment: data.comment || null,
        ratedAt: new Date(),
      },
    });
  }

  /**
   * Get portal user profile.
   */
  async getProfile(companyId: string, userId: string) {
    const resident = await this.getActiveResident(companyId, userId);

    const profile = await prisma.userProfile.findUnique({
      where: { userId },
    });

    return {
      resident: {
        id: resident.id,
        firstName: resident.firstName,
        lastName: resident.lastName,
        email: resident.email,
        mobile: resident.mobile,
        avatarUrl: resident.avatarUrl,
        vehiclePlate: resident.vehiclePlate,
        residentType: resident.residentType,
      },
      profile: profile ? {
        timezone: profile.timezone,
        locale: profile.locale,
      } : null,
    };
  }

  /**
   * Update portal user profile.
   */
  async updateProfile(companyId: string, userId: string, data: {
    mobile?: string; avatarUrl?: string; timezone?: string; locale?: string;
  }) {
    const resident = await this.getActiveResident(companyId, userId);

    // Update resident contact info
    if (data.mobile || data.avatarUrl) {
      await prisma.resident.update({
        where: { id: resident.id },
        data: {
          ...(data.mobile && { mobile: data.mobile }),
          ...(data.avatarUrl && { avatarUrl: data.avatarUrl }),
        },
      });
    }

    // Update user profile preferences
    if (data.timezone || data.locale) {
      await prisma.userProfile.upsert({
        where: { userId },
        update: {
          ...(data.timezone && { timezone: data.timezone }),
          ...(data.locale && { locale: data.locale }),
        },
        create: {
          userId,
          firstName: resident.firstName,
          lastName: resident.lastName,
          ...(data.timezone && { timezone: data.timezone }),
          ...(data.locale && { locale: data.locale }),
        },
      });
    }

    return this.getProfile(companyId, userId);
  }

  // ── Invoice Payment ─────────────────────────

  /**
   * Initiate Stripe Checkout for an invoice.
   * Returns a checkout URL that the frontend redirects to.
   */
  async payInvoice(companyId: string, userId: string, invoiceId: string, returnUrl: string) {
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) throw AppError.notFound('No tenant account linked');

    // Verify invoice belongs to this tenant
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId, tenantId: resident.tenantId },
      include: { tenant: { select: { email: true, firstName: true, lastName: true } } },
    });
    if (!invoice) throw AppError.notFound('Invoice');

    const outstanding = Number(invoice.totalAmount) - Number(invoice.paidAmount);
    if (outstanding <= 0) throw AppError.validation('Invoice is already fully paid');

    // Delegate to payment gateway service
    const result = await paymentGatewayService.initiate(companyId, {
      gateway: 'stripe',
      invoiceId: invoice.id,
      tenantId: resident.tenantId,
      amount: outstanding,
      currency: invoice.currency || 'USD',
      payerEmail: invoice.tenant?.email || undefined,
      payerName: invoice.tenant
        ? `${invoice.tenant.firstName} ${invoice.tenant.lastName}`.trim()
        : undefined,
      propertyId: resident.propertyId,
      returnUrl,
    });

    return {
      checkoutUrl: result.checkoutUrl,
      sessionId: result.gatewayTxnId,
      amount: outstanding,
      currency: invoice.currency || 'USD',
    };
  }

  // ── KYC Self-Upload ─────────────────────────

  private kycService = new KycService();

  /**
   * Get KYC status and document checklist for the portal user.
   */
  async getKycStatus(companyId: string, userId: string) {
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) throw AppError.notFound('No tenant account linked');
    return this.kycService.getKyc(resident.tenantId, companyId);
  }

  /**
   * Submit a KYC document (self-upload from portal).
   * Document goes to 'pending' status — admin must review.
   */
  async submitKycDocument(companyId: string, userId: string, dto: { requirementId: string; documentId: string }) {
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) throw AppError.notFound('No tenant account linked');
    return this.kycService.submitDocument(resident.tenantId, companyId, dto);
  }

  // ── Quick Actions Admin CRUD ───────────────

  async getQuickActions(companyId: string, propertyId?: string) {
    return prisma.portalQuickAction.findMany({
      where: { companyId, ...(propertyId ? { propertyId } : {}) },
      orderBy: [{ propertyId: 'asc' }, { sortOrder: 'asc' }],
      include: { property: { select: { id: true, name: true } } },
    });
  }

  async createQuickAction(companyId: string, data: {
    propertyId: string; label: string; icon?: string;
    actionType: string; actionUrl?: string; sortOrder?: number;
  }) {
    return prisma.portalQuickAction.create({
      data: {
        companyId,
        propertyId: data.propertyId,
        label: data.label,
        icon: data.icon || null,
        actionType: data.actionType,
        actionUrl: data.actionUrl || null,
        sortOrder: data.sortOrder ?? 0,
      },
      include: { property: { select: { id: true, name: true } } },
    });
  }

  async updateQuickAction(companyId: string, actionId: string, data: {
    label?: string; icon?: string; actionType?: string;
    actionUrl?: string; isActive?: boolean; sortOrder?: number;
  }) {
    const existing = await prisma.portalQuickAction.findFirst({ where: { id: actionId, companyId } });
    if (!existing) throw AppError.notFound('Quick action');
    return prisma.portalQuickAction.update({
      where: { id: actionId },
      data: {
        ...(data.label !== undefined ? { label: data.label } : {}),
        ...(data.icon !== undefined ? { icon: data.icon } : {}),
        ...(data.actionType !== undefined ? { actionType: data.actionType } : {}),
        ...(data.actionUrl !== undefined ? { actionUrl: data.actionUrl } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      },
      include: { property: { select: { id: true, name: true } } },
    });
  }

  async deleteQuickAction(companyId: string, actionId: string) {
    const existing = await prisma.portalQuickAction.findFirst({ where: { id: actionId, companyId } });
    if (!existing) throw AppError.notFound('Quick action');
    await prisma.portalQuickAction.delete({ where: { id: actionId } });
  }

  // ── Resident Access Cards CRUD ─────────────

  async getAccessCards(companyId: string, filters: {
    propertyId?: string; residentId?: string; status?: string;
    cardType?: string; search?: string;
    page?: number; limit?: number;
  }) {
    const { page = 1, limit = 25 } = filters;
    const where: any = { companyId };
    if (filters.propertyId) where.propertyId = filters.propertyId;
    if (filters.residentId) where.residentId = filters.residentId;
    if (filters.status) where.status = filters.status;
    if (filters.cardType) where.cardType = filters.cardType;
    if (filters.search) {
      where.OR = [
        { cardNumber: { contains: filters.search, mode: 'insensitive' } },
        { resident: { firstName: { contains: filters.search, mode: 'insensitive' } } },
        { resident: { lastName: { contains: filters.search, mode: 'insensitive' } } },
      ];
    }

    const [data, total] = await Promise.all([
      prisma.residentAccessCard.findMany({
        where,
        include: {
          resident: { select: { id: true, firstName: true, lastName: true, residentType: true } },
          property: { select: { id: true, name: true } },
          issuedBy: { select: { email: true, profile: { select: { firstName: true, lastName: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.residentAccessCard.count({ where }),
    ]);

    return { data, meta: { total, page, limit } };
  }

  async issueAccessCard(companyId: string, issuedById: string, dto: {
    residentId: string; propertyId: string; cardNumber: string;
    cardType?: string; issuedAt?: string; expiresAt?: string; notes?: string;
  }) {
    const trimmedCardNumber = (dto.cardNumber || '').trim();
    if (!trimmedCardNumber) throw AppError.validation('Card number is required');
    if (trimmedCardNumber.length > 32) {
      throw AppError.validation('Card number must be 32 characters or fewer');
    }

    // Check duplicate card number in same company
    const existing = await prisma.residentAccessCard.findFirst({
      where: { companyId, cardNumber: trimmedCardNumber, status: { in: ['active', 'suspended'] } },
    });
    if (existing) throw AppError.conflict('Card number already in use');

    return prisma.residentAccessCard.create({
      data: {
        companyId,
        residentId: dto.residentId,
        propertyId: dto.propertyId,
        cardNumber: trimmedCardNumber,
        cardType: dto.cardType || 'rfid',
        issuedAt: dto.issuedAt ? new Date(dto.issuedAt) : new Date(),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        notes: dto.notes || null,
        issuedById,
      },
      include: {
        resident: { select: { id: true, firstName: true, lastName: true, residentType: true } },
        property: { select: { id: true, name: true } },
      },
    });
  }

  async updateAccessCard(companyId: string, cardId: string, dto: {
    status?: string; notes?: string; expiresAt?: string;
  }) {
    const card = await prisma.residentAccessCard.findFirst({ where: { id: cardId, companyId } });
    if (!card) throw AppError.notFound('Access card');
    return prisma.residentAccessCard.update({
      where: { id: cardId },
      data: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.expiresAt !== undefined ? { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null } : {}),
      },
      include: {
        resident: { select: { id: true, firstName: true, lastName: true, residentType: true } },
        property: { select: { id: true, name: true } },
      },
    });
  }

  async getAccessCardStats(companyId: string) {
    const counts = await prisma.residentAccessCard.groupBy({
      by: ['status'],
      where: { companyId },
      _count: true,
    });
    const byType = await prisma.residentAccessCard.groupBy({
      by: ['cardType'],
      where: { companyId },
      _count: true,
    });
    const expiringSoon = await prisma.residentAccessCard.count({
      where: {
        companyId,
        status: 'active',
        expiresAt: { lte: new Date(Date.now() + 30 * 86400000), gte: new Date() },
      },
    });
    return {
      byStatus: counts.map(c => ({ status: c.status, count: c._count })),
      byType: byType.map(t => ({ type: t.cardType, count: t._count })),
      expiringSoon,
      total: counts.reduce((s, c) => s + c._count, 0),
    };
  }

  // ── Portal Branding ────────────────────────

  async getPortalBranding(companyId: string, propertyId: string) {
    const property = await prisma.property.findFirst({
      where: { id: propertyId, companyId },
      select: {
        settings: true,
        name: true,
        coverImageUrl: true,
        company: { select: { logoUrl: true } },
      },
    });
    if (!property) throw AppError.notFound('Property');
    const settings = (property.settings || {}) as Record<string, any>;
    const portal = settings.portal || {};
    return {
      propertyId,
      propertyName: property.name,
      portalTitle: portal.portalTitle || null,
      logoUrl: portal.logoUrl || null,
      propertyCoverImageUrl: property.coverImageUrl || null,
      companyLogoUrl: property.company?.logoUrl || null,
      primaryColor: portal.primaryColor || '#6366f1',
      accentColor: portal.accentColor || '#a78bfa',
      welcomeMessage: portal.welcomeMessage || `Welcome to ${property.name}`,
      supportEmail: portal.supportEmail || null,
      supportPhone: portal.supportPhone || null,
      showOnlinePayment: portal.showOnlinePayment !== false,
      showMaintenance: portal.showMaintenance !== false,
      showShop: portal.showShop !== false,
      showVisitors: portal.showVisitors !== false,
      showCommunity: portal.showCommunity !== false,
      showBookings: portal.showBookings !== false,
      showMoveRequests: portal.showMoveRequests !== false,
      showResidents: portal.showResidents !== false,
      showKyc: portal.showKyc !== false,
      customCss: portal.customCss || null,
    };
  }

  async updatePortalBranding(companyId: string, propertyId: string, dto: {
    portalTitle?: string | null; logoUrl?: string | null; primaryColor?: string; accentColor?: string;
    welcomeMessage?: string; supportEmail?: string; supportPhone?: string;
    showOnlinePayment?: boolean; showMaintenance?: boolean;
    showShop?: boolean; showVisitors?: boolean;
    showCommunity?: boolean; showBookings?: boolean;
    showMoveRequests?: boolean; showResidents?: boolean; showKyc?: boolean;
    customCss?: string;
  }) {
    const property = await prisma.property.findFirst({
      where: { id: propertyId, companyId },
      select: { settings: true },
    });
    if (!property) throw AppError.notFound('Property');

    const sanitizedDto = { ...dto };
    if (typeof sanitizedDto.portalTitle === 'string') {
      const trimmedTitle = sanitizedDto.portalTitle.trim();
      if (trimmedTitle.length > 60) {
        throw AppError.badRequest('Portal title must be 60 characters or fewer');
      }
      sanitizedDto.portalTitle = trimmedTitle || null;
    }
    if (typeof sanitizedDto.welcomeMessage === 'string') {
      const trimmedWelcome = sanitizedDto.welcomeMessage.trim();
      if (trimmedWelcome.length > 100) {
        throw AppError.badRequest('Welcome message must be 100 characters or fewer');
      }
      sanitizedDto.welcomeMessage = trimmedWelcome;
    }

    const settings = (property.settings || {}) as Record<string, any>;
    settings.portal = { ...(settings.portal || {}), ...sanitizedDto };

    await prisma.property.update({
      where: { id: propertyId },
      data: { settings },
    });

    return this.getPortalBranding(companyId, propertyId);
  }

  // ── Portal Session Tracking ────────────────

  async startSession(companyId: string, userId: string, meta: { ipAddress?: string; userAgent?: string }) {
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
      select: { tenantId: true, unitId: true },
    });
    return prisma.portalSession.create({
      data: {
        companyId,
        userId,
        tenantId: resident?.tenantId || null,
        unitId: resident?.unitId || null,
        ipAddress: meta.ipAddress || null,
        userAgent: meta.userAgent || null,
      },
    });
  }

  async endSession(sessionId: string, companyId: string, userId: string) {
    return prisma.portalSession.updateMany({
      where: { id: sessionId, companyId, userId, endedAt: null },
      data: { endedAt: new Date() },
    });
  }

  async heartbeatSession(sessionId: string, companyId: string, userId: string) {
    return prisma.portalSession.updateMany({
      where: { id: sessionId, companyId, userId, endedAt: null },
      data: { pagesVisited: { increment: 1 } },
    });
  }

  // ── Admin Session Analytics ────────────────

  async getSessionAnalytics(companyId: string, filters: {
    startDate?: string; endDate?: string; propertyId?: string;
  }) {
    const start = filters.startDate || new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];
    const end = filters.endDate || new Date().toISOString().split('T')[0];
    const propId = filters.propertyId && filters.propertyId.trim() ? filters.propertyId.trim() : null;

    // Daily session counts
    const dailyCounts = propId
      ? await prisma.$queryRaw<{ date: string; count: bigint }[]>`
          SELECT DATE(ps.started_at) AS date, COUNT(*) AS count
          FROM portal_sessions ps
          LEFT JOIN units u2 ON u2.id = ps.unit_id
          WHERE ps.company_id = ${companyId}::uuid
            AND u2.property_id = ${propId}::uuid
            AND ps.started_at >= ${start}::date
            AND ps.started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY DATE(ps.started_at)
          ORDER BY date
        `
      : await prisma.$queryRaw<{ date: string; count: bigint }[]>`
          SELECT DATE(started_at) AS date, COUNT(*) AS count
          FROM portal_sessions
          WHERE company_id = ${companyId}::uuid
            AND started_at >= ${start}::date
            AND started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY DATE(started_at)
          ORDER BY date
        `;

    // Summary stats (cap unclosed sessions at 30 min so abandoned tabs don't skew average)
    const summary = propId
      ? await prisma.$queryRaw<{
          total_sessions: bigint;
          unique_users: bigint;
          avg_duration_minutes: number;
          avg_pages: number;
        }[]>`
          SELECT
            COUNT(*) AS total_sessions,
            COUNT(DISTINCT ps.user_id) AS unique_users,
            ROUND(AVG(
              CASE
                WHEN ps.ended_at IS NOT NULL THEN GREATEST(EXTRACT(EPOCH FROM (ps.ended_at - ps.started_at)) / 60, 0)
                ELSE LEAST(GREATEST(EXTRACT(EPOCH FROM (NOW() - ps.started_at)) / 60, 0), 30)
              END
            )::NUMERIC, 1) AS avg_duration_minutes,
            ROUND(AVG(ps.pages_visited)::NUMERIC, 1) AS avg_pages
          FROM portal_sessions ps
          LEFT JOIN units u2 ON u2.id = ps.unit_id
          WHERE ps.company_id = ${companyId}::uuid
            AND u2.property_id = ${propId}::uuid
            AND ps.started_at >= ${start}::date
            AND ps.started_at < (${end}::date + INTERVAL '1 day')
        `
      : await prisma.$queryRaw<{
          total_sessions: bigint;
          unique_users: bigint;
          avg_duration_minutes: number;
          avg_pages: number;
        }[]>`
          SELECT
            COUNT(*) AS total_sessions,
            COUNT(DISTINCT user_id) AS unique_users,
            ROUND(AVG(
              CASE
                WHEN ended_at IS NOT NULL THEN GREATEST(EXTRACT(EPOCH FROM (ended_at - started_at)) / 60, 0)
                ELSE LEAST(GREATEST(EXTRACT(EPOCH FROM (NOW() - started_at)) / 60, 0), 30)
              END
            )::NUMERIC, 1) AS avg_duration_minutes,
            ROUND(AVG(pages_visited)::NUMERIC, 1) AS avg_pages
          FROM portal_sessions
          WHERE company_id = ${companyId}::uuid
            AND started_at >= ${start}::date
            AND started_at < (${end}::date + INTERVAL '1 day')
        `;

    // Top users by session count
    const topUsers = propId
      ? await prisma.$queryRaw<{
          user_id: string; email: string; first_name: string; last_name: string;
          session_count: bigint; total_pages: bigint;
        }[]>`
          SELECT
            ps.user_id, u.email,
            COALESCE(up.first_name, '') AS first_name,
            COALESCE(up.last_name, '') AS last_name,
            COUNT(*) AS session_count,
            SUM(ps.pages_visited) AS total_pages
          FROM portal_sessions ps
          JOIN users u ON u.id = ps.user_id
          LEFT JOIN user_profiles up ON up.user_id = ps.user_id
          LEFT JOIN units u2 ON u2.id = ps.unit_id
          WHERE ps.company_id = ${companyId}::uuid
            AND u2.property_id = ${propId}::uuid
            AND ps.started_at >= ${start}::date
            AND ps.started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY ps.user_id, u.email, up.first_name, up.last_name
          ORDER BY session_count DESC
          LIMIT 20
        `
      : await prisma.$queryRaw<{
          user_id: string; email: string; first_name: string; last_name: string;
          session_count: bigint; total_pages: bigint;
        }[]>`
          SELECT
            ps.user_id, u.email,
            COALESCE(up.first_name, '') AS first_name,
            COALESCE(up.last_name, '') AS last_name,
            COUNT(*) AS session_count,
            SUM(ps.pages_visited) AS total_pages
          FROM portal_sessions ps
          JOIN users u ON u.id = ps.user_id
          LEFT JOIN user_profiles up ON up.user_id = ps.user_id
          WHERE ps.company_id = ${companyId}::uuid
            AND ps.started_at >= ${start}::date
            AND ps.started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY ps.user_id, u.email, up.first_name, up.last_name
          ORDER BY session_count DESC
          LIMIT 20
        `;

    // Peak hours (0-23)
    const peakHours = propId
      ? await prisma.$queryRaw<{ hour: number; count: bigint }[]>`
          SELECT EXTRACT(HOUR FROM ps.started_at)::INT AS hour, COUNT(*) AS count
          FROM portal_sessions ps
          LEFT JOIN units u2 ON u2.id = ps.unit_id
          WHERE ps.company_id = ${companyId}::uuid
            AND u2.property_id = ${propId}::uuid
            AND ps.started_at >= ${start}::date
            AND ps.started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY hour
          ORDER BY hour
        `
      : await prisma.$queryRaw<{ hour: number; count: bigint }[]>`
          SELECT EXTRACT(HOUR FROM started_at)::INT AS hour, COUNT(*) AS count
          FROM portal_sessions
          WHERE company_id = ${companyId}::uuid
            AND started_at >= ${start}::date
            AND started_at < (${end}::date + INTERVAL '1 day')
          GROUP BY hour
          ORDER BY hour
        `;

    // Active now (sessions without ended_at in last 15 min)
    const activeNow = propId
      ? Number(
          (
            await prisma.$queryRaw<{ cnt: bigint }[]>`
              SELECT COUNT(*) AS cnt
              FROM portal_sessions ps
              LEFT JOIN units u2 ON u2.id = ps.unit_id
              WHERE ps.company_id = ${companyId}::uuid
                AND u2.property_id = ${propId}::uuid
                AND ps.ended_at IS NULL
                AND ps.started_at >= ${new Date(Date.now() - 15 * 60 * 1000)}
            `
          )[0]?.cnt || 0,
        )
      : await prisma.portalSession.count({
          where: {
            companyId,
            endedAt: null,
            startedAt: { gte: new Date(Date.now() - 15 * 60 * 1000) },
          },
        });

    return {
      period: { start, end },
      summary: summary[0] ? {
        totalSessions: Number(summary[0].total_sessions),
        uniqueUsers: Number(summary[0].unique_users),
        avgDurationMinutes: Number(summary[0].avg_duration_minutes) || 0,
        avgPages: Number(summary[0].avg_pages) || 0,
      } : { totalSessions: 0, uniqueUsers: 0, avgDurationMinutes: 0, avgPages: 0 },
      activeNow,
      dailyCounts: dailyCounts.map(d => ({ date: String(d.date).split('T')[0], count: Number(d.count) })),
      topUsers: topUsers.map(u => ({
        userId: u.user_id,
        email: u.email,
        name: (u.last_name || '').trim(),
        sessionCount: Number(u.session_count),
        totalPages: Number(u.total_pages),
      })),
      peakHours: peakHours.map(h => ({ hour: h.hour, count: Number(h.count) })),
    };
  }

  // ── Helper ─────────────────────────────────

  private async getActiveResident(companyId: string, userId: string) {
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
    });
    if (!resident) throw AppError.notFound('No active residence found for this user');
    return resident;
  }
}

export const portalService = new PortalService();
