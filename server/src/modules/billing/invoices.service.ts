import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { sequenceService } from '../../common/sequence.service';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { cacheGetOrSet, invalidateCacheByPrefix } from '../../common/redis';
import { billingNotifications } from './billingNotifications.service';
import { workflowEngine } from '../workflow/services/engine.service';
import { glService } from '../gl/gl.service';
import { webhookInvoiceIssued } from '../../common/webhookHooks';
import { calcLeaseTermMonths, getBillingCycleMonths } from '../leases/services/helpers';
import { billingSchedulesService } from './billingSchedules.service';
import { chargeTypesService, METER_MAINTENANCE_CHARGE_CODE } from './chargeTypes.service';
import { isAccountingIntegrationActive } from '../integrations/v6Status.helper';
import { ensurePropertySetupScope } from '../../common/propertySetupScope';
import {
  resolveChargeCategoryMap,
  isCategoryMonthly,
  findLeaseRentChargeType,
  findLeaseDepositChargeType,
  resolveChargeTypeBillType,
  resolveInvoiceBillType,
  INVOICE_BILL_TYPES,
  type InvoiceBillType,
} from './chargeCategory.helper';

/** Adds computed `outstandingAmount` to an invoice object */
function withOutstanding<T extends { totalAmount: any; paidAmount: any }>(inv: T): T & { outstandingAmount: number } {
  return { ...inv, outstandingAmount: Number(inv.totalAmount) - Number(inv.paidAmount) };
}

export class InvoicesService {
  // ── Cache Invalidation ──────────────────────

  async invalidateCompanyCache(companyId: string) {
    await invalidateCacheByPrefix(`invoices:${companyId}:`);
  }

  // ── Query ───────────────────────────────────

  async getReportFilterOptions(companyId: string, propertyId?: string) {
    const cacheKey = `invoices:${companyId}:report-filters:v2:${propertyId || 'all'}`;
    return cacheGetOrSet(cacheKey, 300, async () => {
      const [unitRows, tenantRows] = await Promise.all([
        prisma.unit.findMany({
          where: {
            companyId,
            deletedAt: null,
            ...(propertyId ? { propertyId } : {}),
          },
          select: {
            id: true,
            unitNumber: true,
            floorNumber: true,
            floorLabel: true,
            unitType: true,
            areaSqft: true,
            status: true,
            rate: true,
            currency: true,
            property: { select: { id: true, name: true } },
            shopProfile: { select: { brandName: true } },
          },
        }),
        prisma.tenant.findMany({
          where: {
            companyId,
            deletedAt: null,
          },
          select: { id: true, firstName: true, lastName: true, companyName: true },
        }),
      ]);

      const formatFloor = (u: { floorNumber: number | null; floorLabel: string | null }) => {
        if (u.floorLabel && String(u.floorLabel).trim()) return String(u.floorLabel).trim();
        if (u.floorNumber != null) return `Floor ${u.floorNumber}`;
        return '';
      };

      const floorSet = new Set<string>();
      const units: Array<{
        id: string;
        unitNumber: string;
        floor: string;
        unitType?: string | null;
        areaSqft?: number | null;
        status?: string | null;
        baseRent?: number | null;
        currency?: string | null;
        propertyName?: string | null;
        shopName?: string | null;
      }> = [];
      for (const u of unitRows) {
        const fl = formatFloor(u);
        if (fl) floorSet.add(fl);
        if (u.unitNumber) {
          units.push({
            id: u.id,
            unitNumber: u.unitNumber,
            floor: fl,
            unitType: u.unitType,
            areaSqft: u.areaSqft != null ? Number(u.areaSqft) : null,
            status: u.status,
            baseRent: u.rate != null ? Number(u.rate) : null,
            currency: u.currency,
            propertyName: u.property?.name || null,
            shopName: u.shopProfile?.brandName || null,
          });
        }
      }

      const tenantItems: Array<{ id: string; firstName: string; lastName: string }> = [];
      for (const t of tenantRows) {
        const fn = (t.firstName || '').trim();
        const ln = (t.lastName || t.companyName || '').trim();
        if (fn || ln) {
          tenantItems.push({ id: t.id, firstName: fn, lastName: ln });
        }
      }
      tenantItems.sort((a, b) =>
        (a.firstName || a.lastName).localeCompare(b.firstName || b.lastName, undefined, { numeric: true }),
      );

      const statuses = ['draft', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'void', 'disputed'];

      return {
        floors: Array.from(floorSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        units: units.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true })),
        tenantItems,
        statuses,
      };
    });
  }

  async findAll(companyId: string, filters: {
    tenantId?: string; leaseId?: string; propertyId?: string; status?: string;
    currency?: string; billType?: string;
    startInvoice?: string; endInvoice?: string;
    search?: string; from?: string; to?: string; floor?: string; floorNumber?: number; unitNumber?: string;
    includeLines?: boolean; includeTotals?: boolean;
    sortBy?: string; sortOrder?: 'asc' | 'desc';
    page?: number; limit?: number; all?: boolean;
  }) {
    await ensurePropertySetupScope();
    const cacheKey = `invoices:${companyId}:list:v4:${JSON.stringify(filters)}`;
    return cacheGetOrSet(cacheKey, 60, async () => {
    const {
      tenantId, leaseId, propertyId, status, currency, billType,
      startInvoice, endInvoice, search, from, to,
      floor, floorNumber, unitNumber, includeLines = true, includeTotals = false,
      sortBy, sortOrder = 'asc',
      page = 1, limit = 20, all = false,
    } = filters;
    const where: any = { companyId };
    if (tenantId) where.tenantId = tenantId;
    if (leaseId) where.leaseId = leaseId;
    if (propertyId) where.propertyId = propertyId;
    if (status) where.status = status;
    if (currency) where.currency = currency;
    if (startInvoice || endInvoice) {
      where.invoiceNumber = {};
      if (startInvoice) where.invoiceNumber.gte = startInvoice.trim();
      if (endInvoice) where.invoiceNumber.lte = endInvoice.trim();
    }

    if (billType && (INVOICE_BILL_TYPES as readonly string[]).includes(billType)) {
      where.billType = billType;
    }

    if (from || to) {
      where.invoiceDate = {};
      if (from) where.invoiceDate.gte = new Date(from);
      if (to) {
        const toStr = to.trim();
        where.invoiceDate.lte = toStr.length === 10 ? new Date(`${toStr}T23:59:59.999Z`) : new Date(toStr);
      }
    }

    if (floor || floorNumber !== undefined || unitNumber) {
      const unitWhere: any = {};
      if (unitNumber) unitWhere.unitNumber = unitNumber;
      if (floorNumber !== undefined) {
        unitWhere.floorNumber = floorNumber;
      } else if (floor) {
        const floorMatch = /^Floor\s+(-?\d+)$/i.exec(floor.trim());
        if (floorMatch) {
          const flNum = parseInt(floorMatch[1], 10);
          unitWhere.OR = [
            { floorLabel: floor.trim() },
            { floorNumber: flNum },
          ];
        } else {
          unitWhere.floorLabel = floor.trim();
        }
      }
      where.unit = unitWhere;
    }

    // Matches the invoice number, or an individual tenant's first/last name, or a company
    // tenant's name — searched server-side so it covers every matching invoice, not just
    // whichever page is loaded.
    if (search?.trim()) {
      const q = search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { secondRef: { contains: q, mode: 'insensitive' } },
        { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
        { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
        { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
      ];
    }

    let orderByClause: any = { createdAt: 'desc' };
    if (sortBy) {
      const dir: 'asc' | 'desc' = sortOrder === 'desc' ? 'desc' : 'asc';
      switch (sortBy) {
        case 'issueDate':
          orderByClause = [{ invoiceDate: dir }, { invoiceNumber: dir }];
          break;
        case 'dueDate':
          orderByClause = [{ dueDate: dir }, { invoiceNumber: dir }];
          break;
        case 'floor':
          orderByClause = [{ unit: { floorNumber: dir } }, { unit: { floorLabel: dir } }, { invoiceNumber: dir }];
          break;
        case 'unit':
          orderByClause = [{ unit: { unitNumber: dir } }, { invoiceNumber: dir }];
          break;
        case 'tenant':
          orderByClause = [{ tenant: { companyName: dir } }, { tenant: { firstName: dir } }, { tenant: { lastName: dir } }];
          break;
        case 'totalAmount':
          orderByClause = [{ totalAmount: dir }, { invoiceNumber: dir }];
          break;
        case 'paidAmount':
          orderByClause = [{ paidAmount: dir }, { invoiceNumber: dir }];
          break;
        case 'status':
          orderByClause = [{ status: dir }, { invoiceNumber: dir }];
          break;
        case 'invoiceNumber':
        default:
          orderByClause = { invoiceNumber: dir };
          break;
      }
    }

    // Avoid PostgreSQL's 32,767 bind-parameter limit on `WHERE invoice_id IN (...)` when fetching large sets
    const includeLinesDirectly = includeLines && !all && limit <= 2000;

    const countCacheKey = `invoices:${companyId}:count:${JSON.stringify(where)}`;

    const [data, total, currencyGroupTotals] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          ...(includeLinesDirectly
            ? {
                lines: {
                  include: { chargeType: { select: { id: true, code: true, name: true, category: true } } },
                  orderBy: { sortOrder: 'asc' as const },
                },
                departmentCenter: { select: { id: true, code: true, name: true } },
                costCenter: { select: { id: true, code: true, name: true } },
                _count: { select: { lines: true } },
              }
            : {}),
          tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true, currency: true } },
          unit: { select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true, areaSqft: true } },
          lease: { select: { id: true, leaseNumber: true, startDate: true, endDate: true, leaseTermMonths: true, rentAmount: true } },
          property: { select: { id: true, name: true, coverImageUrl: true, imageUrl: true } },
        },
        orderBy: orderByClause,
        ...(all ? {} : { skip: (page - 1) * limit, take: limit }),
      }),
      cacheGetOrSet(countCacheKey, 120, () => prisma.invoice.count({ where })),
      includeTotals
        ? prisma.invoice.groupBy({
            by: ['currency'],
            where,
            _sum: {
              subtotal: true,
              taxAmount: true,
              totalAmount: true,
              paidAmount: true,
            },
          })
        : Promise.resolve(null),
    ]);

    if (!includeLinesDirectly && includeLines && data.length > 0) {
      const CHUNK_SIZE = 5000;
      const linesByInvoiceId = new Map<string, any[]>();
      for (let i = 0; i < data.length; i += CHUNK_SIZE) {
        const chunkIds = data.slice(i, i + CHUNK_SIZE).map((inv) => inv.id);
        const chunkLines = await prisma.invoiceLine.findMany({
          where: { invoiceId: { in: chunkIds } },
          include: { chargeType: { select: { id: true, code: true, name: true, category: true } } },
          orderBy: { sortOrder: 'asc' },
        });
        for (const line of chunkLines) {
          const arr = linesByInvoiceId.get(line.invoiceId) || [];
          arr.push(line);
          linesByInvoiceId.set(line.invoiceId, arr);
        }
      }
      for (const inv of data as any[]) {
        inv.lines = linesByInvoiceId.get(inv.id) || [];
      }
    }

    let totalsByCurrency: Record<string, { subtotal: number; tax: number; total: number; paid: number; outstanding: number }> | undefined;
    if (currencyGroupTotals) {
      totalsByCurrency = {};
      for (const row of currencyGroupTotals) {
        const cur = row.currency || 'USD';
        const subtotal = Number(row._sum.subtotal || 0);
        const tax = Number(row._sum.taxAmount || 0);
        const totalAmt = Number(row._sum.totalAmount || 0);
        const paid = Number(row._sum.paidAmount || 0);
        totalsByCurrency[cur] = {
          subtotal,
          tax,
          total: totalAmt,
          paid,
          outstanding: Math.max(0, totalAmt - paid),
        };
      }
    }

    const effectiveLimit = all ? (total || 1) : limit;
    return {
      data: data.map(withOutstanding),
      meta: {
        total,
        page: all ? 1 : page,
        limit: effectiveLimit,
        totalPages: all ? 1 : Math.ceil(total / limit),
        ...(totalsByCurrency ? { totalsByCurrency } : {}),
      },
    };
    });
  }

  async findById(id: string, companyId: string) {
    const invoice = await prisma.invoice.findFirst({
      where: { id, companyId },
      include: {
        lines: {
          include: {
            chargeType: {
              select: {
                id: true,
                code: true,
                name: true,
                category: true,
                glAccountCode: true,
                departmentCenterId: true,
                costCenterId: true,
                departmentCenter: { select: { id: true, code: true, name: true } },
                costCenter: { select: { id: true, code: true, name: true } },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
        tenant: {
          select: {
            id: true,
            code: true,
            firstName: true,
            lastName: true,
            companyName: true,
            tenantType: true,
            email: true,
            currency: true,
            glAccountCode: true,
          },
        },
        unit: { select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true, areaSqft: true } },
        lease: { select: { id: true, leaseNumber: true, startDate: true, endDate: true, leaseTermMonths: true, rentAmount: true } },
        property: { select: { id: true, name: true, coverImageUrl: true, imageUrl: true } },
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
        creditNotes: { select: { id: true, invoiceNumber: true, totalAmount: true, status: true } },
        receiptAllocations: {
          include: {
            receipt: {
              select: {
                id: true, receiptNumber: true, receiptDate: true,
                paymentMethod: true, paymentReference: true,
                amount: true, currency: true, status: true,
              },
            },
          },
          orderBy: { allocatedAt: 'desc' },
        },
      },
    });
    if (!invoice) throw AppError.notFound('Invoice');
    return withOutstanding(invoice);
  }

  // ── Dashboard Summary ───────────────────────

  private inFlightDashboardSummaries = new Map<string, Promise<any>>();

  async getDashboardSummary(companyId: string, propertyId?: string, months = 6) {
    const safeMonths = [3, 6, 12].includes(months) ? months : 6;
    const cacheKey = `invoices:${companyId}:dashboard-summary:v4:${propertyId || 'all'}:${safeMonths}`;
    const existingInFlight = this.inFlightDashboardSummaries.get(cacheKey);
    if (existingInFlight) return existingInFlight;

    const run = cacheGetOrSet(cacheKey, 120, async () => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const startOfPrevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const endOfPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const endOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 23, 59, 59, 999);
    const startOfTrend = new Date(now.getFullYear(), now.getMonth() - (safeMonths - 1), 1, 0, 0, 0, 0);

    const fmtDate = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const startOfDayStr = fmtDate(startOfDay);
    const endOfDayStr = fmtDate(endOfDay);
    const startOfMonthStr = fmtDate(startOfMonth);
    const startOfTrendStr = fmtDate(startOfTrend);

    const baseWhere: any = { companyId };
    if (propertyId) baseWhere.propertyId = propertyId;

    const propFilter = propertyId ? Prisma.sql`AND property_id = ${propertyId}::uuid` : Prisma.empty;
    const propFilterI = propertyId ? Prisma.sql`AND i.property_id = ${propertyId}::uuid` : Prisma.empty;
    const propFilterMrl = propertyId ? Prisma.sql`AND mrl.property_id = ${propertyId}::uuid` : Prisma.empty;
    const propFilterMs = propertyId ? Prisma.sql`AND ms.property_id = ${propertyId}::uuid` : Prisma.empty;

    const overdueWhere: any = {
      ...baseWhere,
      invoiceType: 'invoice',
      status: { in: ['overdue', 'issued', 'sent', 'partially_paid'] },
      OR: [
        { status: 'overdue' },
        { dueDate: { lt: startOfDay } },
      ],
    };

    const receiptWhere: any = {
      companyId,
      receiptDate: { gte: startOfMonth, lte: endOfDay },
      status: { in: ['confirmed', 'posted'] },
    };
    if (propertyId) receiptWhere.propertyId = propertyId;

    const prevReceiptWhere: any = {
      companyId,
      receiptDate: { gte: startOfPrevMonth, lte: endOfPrevMonth },
      status: { in: ['confirmed', 'posted'] },
    };
    if (propertyId) prevReceiptWhere.propertyId = propertyId;

    // Run queries in small waves (max 4 concurrent DB queries) with SQL-side aggregation
    // to prevent DB connection pool exhaustion and Node heap spikes under load.

    // Wave 1: KPI counts & currency (4 lightweight queries)
    const [issuedToday, overdueAgg, dueThisWeek, entityWithCurrency] = await Promise.all([
      prisma.invoice.count({
        where: {
          ...baseWhere,
          invoiceType: 'invoice',
          status: { not: 'void' },
          OR: [
            { invoiceDate: { gte: startOfDay, lte: endOfDay } },
            { createdAt: { gte: startOfDay, lte: endOfDay } },
          ],
        },
      }),
      prisma.invoice.aggregate({
        where: overdueWhere,
        _count: true,
        _sum: { totalAmount: true, paidAmount: true },
      }),
      prisma.invoice.count({
        where: {
          ...baseWhere,
          invoiceType: 'invoice',
          status: { in: ['issued', 'sent', 'partially_paid'] },
          dueDate: { gte: startOfDay, lte: endOfWeek },
        },
      }),
      propertyId
        ? prisma.property.findFirst({
            where: { id: propertyId, companyId },
            select: { currency: true },
          })
        : prisma.company.findFirst({
            where: { id: companyId },
            select: { currency: true },
          }),
    ]);

    // Wave 2: MTD & Previous Month revenue aggregates (4 lightweight queries)
    const [receiptAgg, prevReceiptAgg, invoicePaidAgg, prevInvoicePaidAgg] = await Promise.all([
      prisma.receipt.aggregate({
        where: receiptWhere,
        _sum: { amount: true },
      }),
      prisma.receipt.aggregate({
        where: prevReceiptWhere,
        _sum: { amount: true },
      }),
      prisma.invoice.aggregate({
        where: {
          ...baseWhere,
          status: { in: ['paid', 'partially_paid'] },
          OR: [
            { invoiceDate: { gte: startOfMonth, lte: endOfDay } },
            { updatedAt: { gte: startOfMonth, lte: endOfDay } },
          ],
        },
        _sum: { paidAmount: true },
      }),
      prisma.invoice.aggregate({
        where: {
          ...baseWhere,
          status: { in: ['paid', 'partially_paid'] },
          invoiceDate: { gte: startOfPrevMonth, lte: endOfPrevMonth },
        },
        _sum: { paidAmount: true },
      }),
    ]);

    // Wave 3: Grouped invoice analytics — SQL aggregated (max ~25 rows total)
    const [statusGroups, monthlyTrendRows, agingRows, topOverdueRows] = await Promise.all([
      prisma.invoice.groupBy({
        by: ['status'],
        where: {
          ...baseWhere,
          invoiceType: 'invoice',
          status: { not: 'void' },
        },
        _count: { _all: true },
        _sum: { totalAmount: true },
      }),
      prisma.$queryRaw<Array<{ month_key: string; billed: number; collected: number }>>(Prisma.sql`
        SELECT
          to_char(invoice_date, 'YYYY-MM') AS month_key,
          COALESCE(SUM(total_amount), 0)::float8 AS billed,
          COALESCE(SUM(paid_amount), 0)::float8 AS collected
        FROM invoices
        WHERE company_id = ${companyId}::uuid
          ${propFilter}
          AND invoice_type = 'invoice'
          AND status <> 'void'
          AND invoice_date >= ${startOfTrendStr}::date
          AND invoice_date <= ${endOfDayStr}::date
        GROUP BY 1
      `),
      prisma.$queryRaw<Array<{ bucket_key: string; cnt: number; amount: number }>>(Prisma.sql`
        SELECT
          CASE
            WHEN (${startOfDayStr}::date - due_date) <= 0 THEN 'current'
            WHEN (${startOfDayStr}::date - due_date) <= 30 THEN '1_30'
            WHEN (${startOfDayStr}::date - due_date) <= 60 THEN '31_60'
            WHEN (${startOfDayStr}::date - due_date) <= 90 THEN '61_90'
            ELSE '90_plus'
          END AS bucket_key,
          COUNT(*)::int AS cnt,
          COALESCE(SUM(GREATEST(0, COALESCE(total_amount, 0) - COALESCE(paid_amount, 0))), 0)::float8 AS amount
        FROM invoices
        WHERE company_id = ${companyId}::uuid
          ${propFilter}
          AND invoice_type = 'invoice'
          AND status IN ('issued', 'sent', 'partially_paid', 'overdue')
          AND (COALESCE(total_amount, 0) - COALESCE(paid_amount, 0)) > 0
        GROUP BY 1
      `),
      prisma.$queryRaw<Array<{
        tenant_id: string;
        tenant_type: string | null;
        first_name: string | null;
        last_name: string | null;
        company_name: string | null;
        overdue_amount: number;
        invoice_count: number;
        max_days_overdue: number;
      }>>(Prisma.sql`
        SELECT
          t.id::text AS tenant_id,
          t.tenant_type,
          t.first_name,
          t.last_name,
          t.company_name,
          COALESCE(SUM(GREATEST(0, COALESCE(i.total_amount, 0) - COALESCE(i.paid_amount, 0))), 0)::float8 AS overdue_amount,
          COUNT(*)::int AS invoice_count,
          MAX(GREATEST(1, (${startOfDayStr}::date - i.due_date)))::int AS max_days_overdue
        FROM invoices i
        INNER JOIN tenants t ON t.id = i.tenant_id
        WHERE i.company_id = ${companyId}::uuid
          ${propFilterI}
          AND i.invoice_type = 'invoice'
          AND i.status IN ('issued', 'sent', 'partially_paid', 'overdue')
          AND (COALESCE(i.total_amount, 0) - COALESCE(i.paid_amount, 0)) > 0
          AND ((${startOfDayStr}::date - i.due_date) > 0 OR i.status = 'overdue')
        GROUP BY t.id, t.tenant_type, t.first_name, t.last_name, t.company_name
        ORDER BY overdue_amount DESC
        LIMIT 5
      `),
    ]);

    // Wave 4: Charge type mix & Meter/Utility analytics — SQL aggregated (max ~40 rows total)
    const [chargeRows, meterTotalsRows, meterBreakdownRows, utilityTrendRows] = await Promise.all([
      prisma.$queryRaw<Array<{ charge_name: string; amount: number }>>(Prisma.sql`
        SELECT
          COALESCE(ct.name, 'Other') AS charge_name,
          COALESCE(SUM(GREATEST(0, COALESCE(il.line_total, 0))), 0)::float8 AS amount
        FROM invoice_lines il
        INNER JOIN invoices i ON i.id = il.invoice_id
        LEFT JOIN charge_types ct ON ct.id = il.charge_type_id
        WHERE i.company_id = ${companyId}::uuid
          ${propFilterI}
          AND i.invoice_type = 'invoice'
          AND i.status <> 'void'
          AND i.invoice_date >= ${startOfTrendStr}::date
          AND i.invoice_date <= ${endOfDayStr}::date
          AND COALESCE(il.line_total, 0) > 0
        GROUP BY COALESCE(ct.name, 'Other')
        ORDER BY amount DESC
      `),
      prisma.$queryRaw<Array<{ total_meters: number; active_meters: number; recorded_this_month: number }>>(Prisma.sql`
        SELECT
          (SELECT COUNT(*)::int FROM meter_setups WHERE company_id = ${companyId}::uuid ${propFilter}) AS total_meters,
          (SELECT COUNT(DISTINCT meter_no)::int FROM meter_setups WHERE company_id = ${companyId}::uuid ${propFilter} AND is_active = true) AS active_meters,
          (
            SELECT COUNT(DISTINCT mrl.meter_no)::int
            FROM meter_record_list mrl
            WHERE mrl.company_id = ${companyId}::uuid
              ${propFilterMrl}
              AND mrl.bill_date >= ${startOfMonthStr}::date
              AND mrl.bill_date <= ${endOfDayStr}::date
              AND EXISTS (
                SELECT 1 FROM meter_setups ms
                WHERE ms.company_id = mrl.company_id
                  ${propFilterMs}
                  AND ms.is_active = true
                  AND ms.meter_no = mrl.meter_no
              )
          ) AS recorded_this_month
      `),
      prisma.$queryRaw<Array<{ dim: string; key: string; cnt: number }>>(Prisma.sql`
        SELECT 'type' AS dim, COALESCE(NULLIF(meter_type, ''), 'other') AS key, COUNT(*)::int AS cnt
        FROM meter_setups
        WHERE company_id = ${companyId}::uuid ${propFilter}
        GROUP BY 2
        UNION ALL
        SELECT 'category' AS dim, COALESCE(NULLIF(category, ''), 'other') AS key, COUNT(*)::int AS cnt
        FROM meter_setups
        WHERE company_id = ${companyId}::uuid ${propFilter}
        GROUP BY 2
        UNION ALL
        SELECT 'usage' AS dim, COALESCE(NULLIF(usage_type, ''), 'unassigned') AS key, COUNT(*)::int AS cnt
        FROM meter_setups
        WHERE company_id = ${companyId}::uuid ${propFilter}
        GROUP BY 2
      `),
      prisma.$queryRaw<Array<{ month_key: string; units: number; amount: number }>>(Prisma.sql`
        SELECT
          to_char(bill_date, 'YYYY-MM') AS month_key,
          COALESCE(SUM(GREATEST(0, COALESCE(end_unit, 0) - COALESCE(start_unit, 0))), 0)::float8 AS units,
          COALESCE(SUM(GREATEST(0, COALESCE(end_unit, 0) - COALESCE(start_unit, 0)) * COALESCE(rate, 0)), 0)::float8 AS amount
        FROM meter_record_list
        WHERE company_id = ${companyId}::uuid
          ${propFilter}
          AND bill_date >= ${startOfTrendStr}::date
          AND bill_date <= ${endOfDayStr}::date
        GROUP BY 1
      `),
    ]);

    const totalOverdue = Math.max(0, Number(overdueAgg._sum.totalAmount || 0) - Number(overdueAgg._sum.paidAmount || 0));
    const mtdRevenue = Math.max(Number(receiptAgg._sum.amount || 0), Number(invoicePaidAgg._sum.paidAmount || 0));
    const prevMonthRevenue = Math.max(Number(prevReceiptAgg._sum.amount || 0), Number(prevInvoicePaidAgg._sum.paidAmount || 0));
    const mtdGrowthPct = prevMonthRevenue > 0
      ? Math.round(((mtdRevenue - prevMonthRevenue) / prevMonthRevenue) * 1000) / 10
      : null;

    // Build N-month trend series
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthBuckets = new Map<string, { month: string; billed: number; collected: number }>();
    for (let i = safeMonths - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = safeMonths === 12
        ? `${MONTH_NAMES[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`
        : MONTH_NAMES[d.getMonth()];
      monthBuckets.set(key, { month: label, billed: 0, collected: 0 });
    }
    for (const row of monthlyTrendRows) {
      const bucket = monthBuckets.get(row.month_key);
      if (bucket) {
        bucket.billed = Number(row.billed || 0);
        bucket.collected = Number(row.collected || 0);
      }
    }
    const monthlyTrend = Array.from(monthBuckets.values()).map((b) => ({
      month: b.month,
      billed: Math.round(b.billed * 100) / 100,
      collected: Math.round(b.collected * 100) / 100,
    }));

    // Status breakdown & total invoice count
    const statusBreakdown = statusGroups.map((g) => ({
      status: g.status,
      count: g._count._all,
      amount: Math.round(Number(g._sum.totalAmount || 0) * 100) / 100,
    }));
    const totalInvoices = statusBreakdown.reduce((acc, s) => acc + s.count, 0);

    // Aging buckets + total outstanding
    const agingByKey = new Map(agingRows.map((r) => [r.bucket_key, { count: Number(r.cnt || 0), amount: Number(r.amount || 0) }]));
    const agingDefs = [
      { key: 'current', bucket: 'Current' },
      { key: '1_30', bucket: '1–30 Days' },
      { key: '31_60', bucket: '31–60 Days' },
      { key: '61_90', bucket: '61–90 Days' },
      { key: '90_plus', bucket: '90+ Days' },
    ];
    let totalOutstanding = 0;
    const agingBuckets = agingDefs.map((def) => {
      const row = agingByKey.get(def.key);
      const amount = row?.amount || 0;
      totalOutstanding += amount;
      return {
        bucket: def.bucket,
        count: row?.count || 0,
        amount: Math.round(amount * 100) / 100,
      };
    });

    // Top 5 Overdue Tenants
    const topOverdueTenants = topOverdueRows.map((t) => {
      const isCompany = t.tenant_type === 'company' || t.tenant_type === 'corporate';
      const tenantName = (isCompany ? (t.company_name || t.last_name) : (t.last_name || t.first_name)) || 'Unknown';
      return {
        tenantId: t.tenant_id,
        tenantName,
        overdueAmount: Math.round(Number(t.overdue_amount || 0) * 100) / 100,
        invoiceCount: Number(t.invoice_count || 0),
        maxDaysOverdue: Number(t.max_days_overdue || 1),
      };
    });

    // Revenue by charge type (top 5 + Other)
    const sortedCharges: Array<[string, number]> = chargeRows
      .map((r): [string, number] => [r.charge_name || 'Other', Math.max(0, Number(r.amount || 0))])
      .filter(([, amt]) => amt > 0);
    const totalChargeAmount = sortedCharges.reduce((sum, [, v]) => sum + v, 0);
    const topCharges = sortedCharges.slice(0, 5);
    const otherAmount = sortedCharges.slice(5).reduce((sum, [, v]) => sum + v, 0);
    if (otherAmount > 0) topCharges.push(['Other', otherAmount]);
    const revenueByChargeType = topCharges.map(([name, amount]) => ({
      name,
      amount: Math.round(amount * 100) / 100,
      pct: totalChargeAmount > 0 ? Math.round((amount / totalChargeAmount) * 1000) / 10 : 0,
    }));

    // Collection rate for current month
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentMonthBilled = monthBuckets.get(currentMonthKey)?.billed || 0;
    const collectionRate = currentMonthBilled > 0
      ? Math.min(100, Math.round((mtdRevenue / currentMonthBilled) * 100))
      : 0;

    // Meter Setup Portfolio & Utility Consumption Summary
    const meterTotals = meterTotalsRows[0] || { total_meters: 0, active_meters: 0, recorded_this_month: 0 };
    const totalMeters = Number(meterTotals.total_meters || 0);
    const activeMeters = Number(meterTotals.active_meters || 0);
    const inactiveMeters = Math.max(0, totalMeters - activeMeters);
    const recordedThisMonth = Number(meterTotals.recorded_this_month || 0);
    const readingCoveragePct = activeMeters > 0
      ? Math.min(100, Math.round((recordedThisMonth / activeMeters) * 100))
      : 0;

    const toMeterBreakdown = (dim: string) =>
      meterBreakdownRows
        .filter((r) => r.dim === dim)
        .map((r) => ({ key: r.key, count: Number(r.cnt || 0) }))
        .sort((a, b) => b.count - a.count)
        .map(({ key, count }) => ({
          key,
          count,
          pct: totalMeters > 0 ? Math.round((count / totalMeters) * 1000) / 10 : 0,
        }));

    const utilityMonthBuckets = new Map<string, { month: string; units: number; amount: number }>();
    for (const [key, b] of monthBuckets.entries()) {
      utilityMonthBuckets.set(key, { month: b.month, units: 0, amount: 0 });
    }
    let totalUtilityUnits = 0;
    let totalUtilityAmount = 0;
    for (const row of utilityTrendRows) {
      const units = Number(row.units || 0);
      const amount = Number(row.amount || 0);
      totalUtilityUnits += units;
      totalUtilityAmount += amount;
      const ub = utilityMonthBuckets.get(row.month_key);
      if (ub) {
        ub.units = units;
        ub.amount = amount;
      }
    }

    const meterSummary = {
      totalMeters,
      activeMeters,
      inactiveMeters,
      recordedThisMonth,
      readingCoveragePct,
      totalUtilityUnits: Math.round(totalUtilityUnits * 100) / 100,
      totalUtilityAmount: Math.round(totalUtilityAmount * 100) / 100,
      byType: toMeterBreakdown('type'),
      byCategory: toMeterBreakdown('category'),
      byUsage: toMeterBreakdown('usage'),
      monthlyUtilityTrend: Array.from(utilityMonthBuckets.values()).map((u) => ({
        month: u.month,
        units: Math.round(u.units * 100) / 100,
        amount: Math.round(u.amount * 100) / 100,
      })),
    };

    return {
      issuedToday,
      overdueCount: overdueAgg._count || 0,
      totalOverdue,
      dueThisWeek,
      mtdRevenue,
      mtdGrowthPct,
      totalInvoices,
      totalOutstanding: Math.round(totalOutstanding * 100) / 100,
      collectionRate,
      currency: entityWithCurrency?.currency || 'USD',
      monthlyTrend,
      statusBreakdown,
      agingBuckets,
      revenueByChargeType,
      topOverdueTenants,
      meterSummary,
    };
    }).finally(() => {
      this.inFlightDashboardSummaries.delete(cacheKey);
    });

    this.inFlightDashboardSummaries.set(cacheKey, run);
    return run;
  }

  // ── Invoice Number ──────────────────────────

  async generateInvoiceNumber(companyId: string, propertyId?: string | null): Promise<string> {
    return sequenceService.next(companyId, 'invoice', { propertyId });
  }

  async generateTempInvoiceNumber(companyId: string, propertyId?: string | null): Promise<string> {
    return sequenceService.next(companyId, 'tmp_invoice', { propertyId, prefix: 'TMPINV' });
  }

  // ── Manual Invoice Creation / Draft Editing / Issuing ──

  private async prepareManualInvoiceData(companyId: string, dto: Record<string, unknown>) {
    const lines = dto.lines as Array<{
      chargeTypeId: string; description: string; quantity?: number; unitPrice: number; maintenanceFee?: number; taxRate?: number; discountPct?: number;
    }>;

    let subtotal = 0;
    let totalTax = 0;
    const lineData = lines.map((line, idx) => {
      const qty = line.quantity !== undefined && line.quantity !== null ? Number(line.quantity) : 1;
      const discountMultiplier = 1 - ((line.discountPct || 0) / 100);
      const usageAmount = Math.round(qty * line.unitPrice * discountMultiplier * 100) / 100;
      const maintenanceFee = Math.round(Math.max(0, Number(line.maintenanceFee || 0)) * 100) / 100;
      const amount = Math.round((usageAmount + maintenanceFee) * 100) / 100;
      const taxRate = line.taxRate || 0;
      const taxAmount = Math.round(amount * taxRate * 100) / 100;
      const lineTotal = Math.round((amount + taxAmount) * 100) / 100;
      subtotal = Math.round((subtotal + amount) * 100) / 100;
      totalTax = Math.round((totalTax + taxAmount) * 100) / 100;

      return {
        chargeTypeId: line.chargeTypeId,
        description: line.description,
        quantity: qty,
        unitPrice: line.unitPrice,
        discountPct: line.discountPct || 0,
        maintenanceFee,
        amount,
        taxRate,
        taxAmount,
        lineTotal,
        sortOrder: idx,
      };
    });

    const totalAmount = Math.round((subtotal + totalTax) * 100) / 100;
    const propertyId = dto.propertyId as string;
    const currency = (dto.currency as string) || 'USD';

    if (await isAccountingIntegrationActive(companyId, propertyId)) {
      if (
        !((dto.departmentCenterId as string) || '').trim() ||
        !((dto.costCenterId as string) || '').trim()
      ) {
        throw AppError.validation('Department and Cost Center are required');
      }
      const lineChargeIds = Array.from(
        new Set(lines.map((l) => l.chargeTypeId).filter((id): id is string => Boolean(id))),
      );
      if (lineChargeIds.length > 0) {
        const cts = await prisma.chargeType.findMany({
          where: { id: { in: lineChargeIds }, companyId },
          select: { id: true, name: true, glAccountCode: true },
        });
        const ctMap = new Map(cts.map((ct) => [ct.id, ct]));
        for (const l of lines) {
          const ct = ctMap.get(l.chargeTypeId);
          if (!ct?.glAccountCode?.trim()) {
            throw AppError.validation(
              `Charge "${ct?.name || 'selected'}" must have GL Account Code configured`,
            );
          }
        }
      }
    }

    let currencyRate: number | null = dto.currencyRate != null ? Number(dto.currencyRate) : null;
    if (currencyRate == null && propertyId && currency) {
      const rateRow = await prisma.currencyRate.findFirst({
        where: { companyId, propertyId, currency, isActive: true },
        orderBy: { effectiveDate: 'desc' },
      });
      if (rateRow) {
        currencyRate = Number(rateRow.rate);
      } else {
        const baseRow = await prisma.currencyRate.findFirst({
          where: { companyId, propertyId, isBaseCurrency: true, isActive: true },
        });
        if (baseRow && baseRow.currency === currency) {
          currencyRate = 1;
        }
      }
    }

    const lineCtIds = Array.from(new Set(lines.map((l) => l.chargeTypeId).filter(Boolean)));
    const [catMap, lineCts] = await Promise.all([
      resolveChargeCategoryMap(companyId, propertyId),
      lineCtIds.length > 0
        ? prisma.chargeType.findMany({
            where: { id: { in: lineCtIds } },
            select: { id: true, code: true, category: true },
          })
        : Promise.resolve([]),
    ]);
    const lineBillTypes = new Set<InvoiceBillType>(
      lineCts.map((ct) => resolveChargeTypeBillType(catMap, ct)),
    );
    if (lineBillTypes.size > 1) {
      throw AppError.validation(
        'All charge items on a single invoice must belong to the same Invoice Type (Monthly, Rental, Deposit, or Other).',
      );
    }

    const rawBillType = typeof dto.billType === 'string' ? dto.billType.trim().toLowerCase() : '';
    const hasExplicitBillType = (INVOICE_BILL_TYPES as readonly string[]).includes(rawBillType);
    if (hasExplicitBillType && lineBillTypes.size === 1 && !lineBillTypes.has(rawBillType as InvoiceBillType)) {
      const actualType = Array.from(lineBillTypes)[0];
      throw AppError.validation(
        `Selected charge items belong to Invoice Type "${actualType}", which does not match "${rawBillType}".`,
      );
    }
    const resolvedBillType: InvoiceBillType = hasExplicitBillType
      ? (rawBillType as InvoiceBillType)
      : resolveInvoiceBillType(catMap, lineCts);

    return {
      propertyId,
      currency,
      currencyRate,
      resolvedBillType,
      lineData,
      subtotal,
      totalTax,
      totalAmount,
    };
  }

  /**
   * Saves a manually created invoice in `draft` status.
   * GL auto-posting, partial-rent schedule reconciliation, notifications, and webhooks
   * are intentionally deferred until the draft is explicitly issued via `issue()`.
   */
  async createManual(companyId: string, dto: Record<string, unknown>, userId: string) {
    const prepared = await this.prepareManualInvoiceData(companyId, dto);
    const invoiceNumber = await this.generateInvoiceNumber(companyId, prepared.propertyId);

    const invoice = await prisma.invoice.create({
      data: {
        companyId,
        propertyId: prepared.propertyId,
        unitId: (dto.unitId as string) || null,
        tenantId: dto.tenantId as string,
        leaseId: (dto.leaseId as string) || null,
        departmentCenterId: (dto.departmentCenterId as string) || null,
        costCenterId: (dto.costCenterId as string) || null,
        invoiceNumber,
        invoiceType: 'invoice',
        billType: prepared.resolvedBillType,
        status: 'draft',
        invoiceDate: new Date(dto.invoiceDate as string),
        dueDate: new Date(dto.dueDate as string),
        periodFrom: dto.periodFrom ? new Date(dto.periodFrom as string) : null,
        periodTo: dto.periodTo ? new Date(dto.periodTo as string) : null,
        subtotal: prepared.subtotal,
        taxAmount: prepared.totalTax,
        totalAmount: prepared.totalAmount,
        paidAmount: 0,
        currency: prepared.currency,
        currencyRate: prepared.currencyRate,
        secondRef: (dto.secondRef as string)?.trim() || null,
        notes: (dto.notes as string) || null,
        createdBy: userId,
        lines: { create: prepared.lineData },
      },
      include: {
        lines: {
          include: {
            chargeType: {
              select: {
                code: true,
                name: true,
                category: true,
                glAccountCode: true,
                departmentCenterId: true,
                costCenterId: true,
              },
            },
          },
        },
        tenant: { select: { id: true, firstName: true, lastName: true } },
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
    });

    await this.invalidateCompanyCache(companyId);
    return invoice;
  }

  /**
   * Edits an existing `draft` sale invoice (header fields + full line replacement).
   */
  async updateDraft(id: string, companyId: string, dto: Record<string, unknown>, _userId: string) {
    const existing = await prisma.invoice.findFirst({ where: { id, companyId } });
    if (!existing) throw AppError.notFound('Invoice');
    if (existing.status !== 'draft' || existing.invoiceType !== 'invoice') {
      throw AppError.validation('Only draft invoices can be edited');
    }

    const prepared = await this.prepareManualInvoiceData(companyId, dto);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
      return tx.invoice.update({
        where: { id },
        data: {
          propertyId: prepared.propertyId,
          unitId: (dto.unitId as string) || null,
          tenantId: dto.tenantId as string,
          leaseId: (dto.leaseId as string) || null,
          departmentCenterId: (dto.departmentCenterId as string) || null,
          costCenterId: (dto.costCenterId as string) || null,
          billType: prepared.resolvedBillType,
          invoiceDate: new Date(dto.invoiceDate as string),
          dueDate: new Date(dto.dueDate as string),
          periodFrom: dto.periodFrom ? new Date(dto.periodFrom as string) : null,
          periodTo: dto.periodTo ? new Date(dto.periodTo as string) : null,
          subtotal: prepared.subtotal,
          taxAmount: prepared.totalTax,
          totalAmount: prepared.totalAmount,
          currency: prepared.currency,
          currencyRate: prepared.currencyRate,
          secondRef: (dto.secondRef as string)?.trim() || null,
          notes: (dto.notes as string) || null,
          lines: { create: prepared.lineData },
        },
        include: {
          lines: {
            include: {
              chargeType: {
                select: {
                  code: true,
                  name: true,
                  category: true,
                  glAccountCode: true,
                  departmentCenterId: true,
                  costCenterId: true,
                },
              },
            },
          },
          tenant: { select: { id: true, firstName: true, lastName: true } },
          departmentCenter: { select: { id: true, code: true, name: true } },
          costCenter: { select: { id: true, code: true, name: true } },
        },
      });
    });

    await this.invalidateCompanyCache(companyId);
    return updated;
  }

  /**
   * Transitions a `draft` invoice to `issued`, executing GL auto-posting,
   * partially-paid lease Rent schedule reconciliation, tenant notification, and webhook.
   */
  async issue(id: string, companyId: string, _userId: string) {
    const existing = await prisma.invoice.findFirst({
      where: { id, companyId },
      include: {
        lines: {
          include: {
            chargeType: {
              select: {
                code: true,
                name: true,
                category: true,
                glAccountCode: true,
                departmentCenterId: true,
                costCenterId: true,
              },
            },
          },
        },
        tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true } },
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
    });
    if (!existing) throw AppError.notFound('Invoice');
    if (existing.status !== 'draft') {
      throw AppError.validation(`Only draft invoices can be issued (current status: ${existing.status})`);
    }
    if (!existing.lines || existing.lines.length === 0) {
      throw AppError.validation('Cannot issue an invoice with no line items');
    }

    const invDeptId =
      existing.departmentCenterId ||
      existing.lines.find((l) => l.chargeType?.departmentCenterId)?.chargeType?.departmentCenterId ||
      null;
    const invCcId =
      existing.costCenterId ||
      existing.lines.find((l) => l.chargeType?.costCenterId)?.chargeType?.costCenterId ||
      null;

    const accountingActive = await isAccountingIntegrationActive(companyId, existing.propertyId);
    if (accountingActive) {
      if (!invDeptId || !invCcId) {
        throw AppError.validation('Department and Cost Center are required before issuing this invoice');
      }
      for (const l of existing.lines) {
        if (!l.chargeType?.glAccountCode?.trim()) {
          throw AppError.validation(
            `Charge "${l.chargeType?.name || l.description}" must have GL Account Code configured before issuing`,
          );
        }
      }
    }

    // Atomically transition draft -> issued so two concurrent issue() calls cannot
    // double-post GL journals or send duplicate notifications.
    const claimed = await prisma.invoice.updateMany({
      where: { id, companyId, status: 'draft' },
      data: { status: 'issued' },
    });
    if (claimed.count === 0) {
      throw AppError.validation('Invoice has already been issued or is no longer in draft status');
    }

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id, companyId },
      include: {
        lines: {
          include: {
            chargeType: {
              select: {
                code: true,
                name: true,
                category: true,
                glAccountCode: true,
                departmentCenterId: true,
                costCenterId: true,
              },
            },
          },
        },
        tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true } },
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
    });

    const invoiceNumber = invoice.invoiceNumber;
    const subtotal = Number(invoice.subtotal);
    const totalTax = Number(invoice.taxAmount);

    // GL auto-posting: Dr Accounts Receivable / Cr per ChargeType GL Account / Cr Tax Payable
    if (accountingActive) {
      const glLines: Array<{
        accountCode: string;
        debit: number;
        credit: number;
        description?: string;
        departmentCenterId?: string | null;
        costCenterId?: string | null;
      }> = [
        {
          accountCode: '1-2210',
          debit: Number(invoice.totalAmount),
          credit: 0,
          description: `AR — ${invoiceNumber}`,
          departmentCenterId: invDeptId,
          costCenterId: invCcId,
        },
      ];
      const activeLines = invoice.lines.filter((l) => Number(l.amount) > 0);
      if (activeLines.length > 0) {
        const hasAnyMaintFee = activeLines.some((l) => Number((l as any).maintenanceFee || 0) > 0);
        const meterMaintCt = hasAnyMaintFee
          ? await chargeTypesService.ensureMeterMaintenanceChargeType(companyId, existing.propertyId)
          : null;

        for (const invLine of activeLines) {
          const lineAmount = Math.round(Number(invLine.amount) * 100) / 100;
          const maintFee = Math.min(
            lineAmount,
            Math.round(Math.max(0, Number((invLine as any).maintenanceFee || 0)) * 100) / 100,
          );
          const usageAmt = Math.round((lineAmount - maintFee) * 100) / 100;
          const isMaintOnly =
            (invLine.chargeType?.code || '').trim().toUpperCase() === METER_MAINTENANCE_CHARGE_CODE;
          const creditAccountCode = invLine.chargeType?.glAccountCode?.trim() || '4100';
          const lineDesc = invLine.description || invLine.chargeType?.name || 'Revenue';

          if (usageAmt > 0) {
            glLines.push({
              accountCode: creditAccountCode,
              debit: 0,
              credit: usageAmt,
              description: `${lineDesc} — ${invoiceNumber}`,
              departmentCenterId: invLine.chargeType?.departmentCenterId || invDeptId,
              costCenterId: invLine.chargeType?.costCenterId || invCcId,
            });
          }
          if (maintFee > 0) {
            const maintAccountCode =
              (isMaintOnly
                ? invLine.chargeType?.glAccountCode?.trim()
                : meterMaintCt?.glAccountCode?.trim()) ||
              invLine.chargeType?.glAccountCode?.trim() ||
              '4100';
            const maintLabel = meterMaintCt?.name || 'Meter Maintenance Fee';
            glLines.push({
              accountCode: maintAccountCode,
              debit: 0,
              credit: maintFee,
              description: isMaintOnly
                ? `${lineDesc} — ${invoiceNumber}`
                : `${maintLabel} (${lineDesc}) — ${invoiceNumber}`,
              departmentCenterId:
                (isMaintOnly ? invLine.chargeType?.departmentCenterId : meterMaintCt?.departmentCenterId) ||
                invLine.chargeType?.departmentCenterId ||
                invDeptId,
              costCenterId:
                (isMaintOnly ? invLine.chargeType?.costCenterId : meterMaintCt?.costCenterId) ||
                invLine.chargeType?.costCenterId ||
                invCcId,
            });
          }
        }
      } else if (subtotal > 0) {
        glLines.push({
          accountCode: '4100',
          debit: 0,
          credit: subtotal,
          description: `Revenue — ${invoiceNumber}`,
          departmentCenterId: invDeptId,
          costCenterId: invCcId,
        });
      }
      if (totalTax > 0) {
        glLines.push({
          accountCode: '2200',
          debit: 0,
          credit: totalTax,
          description: `Tax Payable — ${invoiceNumber}`,
          departmentCenterId: invDeptId,
          costCenterId: invCcId,
        });
      }
      await glService.postAutoJournal({
        companyId,
        entryDate: invoice.invoiceDate.toISOString().split('T')[0],
        entryType: 'ar_invoice',
        description: `AR Invoice ${invoiceNumber}`,
        referenceType: 'invoice',
        referenceId: invoice.id,
        propertyId: invoice.propertyId,
        departmentCenterId: invDeptId,
        costCenterId: invCcId,
        lines: glLines,
      });
    }

    // Reconcile partially-paid (non-monthly) lease Rent schedule if this invoice includes Rent
    const hasRentLine = invoice.lines.some((l) => {
      const code = (l.chargeType?.code || '').trim().toUpperCase();
      const cat = (l.chargeType?.category || '').trim().toLowerCase();
      return code === 'RENT' || cat === 'rent';
    });
    if (hasRentLine && invoice.invoiceType === 'invoice') {
      try {
        await billingSchedulesService.reconcilePartialRentScheduleForInvoice({
          companyId,
          leaseId: invoice.leaseId,
          tenantId: invoice.tenantId,
          unitId: invoice.unitId,
          propertyId: invoice.propertyId,
          invoiceId: invoice.id,
          mode: 'invoice_created',
        });
      } catch (err: any) {
        logger.error(`Failed to reconcile partial-rent schedule for invoice ${invoice.invoiceNumber}: ${err.message}`);
      }
    }

    // Send notification & webhook
    const tenantName = invoice.tenant?.tenantType === 'company'
      ? invoice.tenant.companyName || ''
      : `${invoice.tenant?.firstName || ''} ${invoice.tenant?.lastName || ''}`.trim();
    billingNotifications.invoiceIssued({
      ...invoice,
      totalAmount: invoice.totalAmount,
      currency: invoice.currency || 'USD',
      companyId,
      tenantId: invoice.tenantId,
    }, tenantName);

    webhookInvoiceIssued(invoice);
    await this.invalidateCompanyCache(companyId);
    return invoice;
  }

  async bulkIssue(invoiceIds: string[], companyId: string, userId: string) {
    const uniqueIds = Array.from(new Set(invoiceIds));
    const issuedIds: string[] = [];
    const failed: Array<{ id: string; message: string }> = [];

    for (const id of uniqueIds) {
      try {
        await this.issue(id, companyId, userId);
        issuedIds.push(id);
      } catch (err: any) {
        failed.push({ id, message: err?.message || 'Failed to issue invoice' });
      }
    }

    return { issued: issuedIds.length, issuedIds, failed };
  }

  // ── Direct Invoices from Lease Activation ──

  /**
   * Auto-creates direct invoices on lease activation for all non-monthly
   * (ChargeCategory.monthly === false) charges, grouped into one invoice per Charge Category:
   *  - Base Rent (affected by paymentType 'fully' vs 'partially' only)
   *  - Security Deposit (always 100%, separate invoice from Rent)
   *  - Additional non-monthly leaseCharges (qty = 1 x amount, grouped by their category)
   *  - Monthly charges (ChargeCategory.monthly === true) are NEVER direct-invoiced here;
   *    they are handled via active Billing Schedules.
   */
  async createFromLease(lease: any, userId: string): Promise<any[]> {
    const created: any[] = [];
    const invoiceDate  = new Date();
    const startDate    = new Date(lease.startDate);
    const dueDate      = new Date(invoiceDate);
    dueDate.setDate(dueDate.getDate() + (lease.paymentDueDays || 7));
    const periodTo     = lease.endDate ? new Date(lease.endDate) : null;
    const currency     = lease.currency || 'USD';

    let currencyRate: number | null = lease.currencyRate ? Number(lease.currencyRate) : null;
    if ((currencyRate == null || currencyRate <= 1) && lease.companyId && currency) {
      const rateRow =
        (lease.propertyId
          ? await prisma.currencyRate.findFirst({
              where: { companyId: lease.companyId, propertyId: lease.propertyId, currency, isActive: true },
              orderBy: { effectiveDate: 'desc' },
            })
          : null) ||
        (await prisma.currencyRate.findFirst({
          where: { companyId: lease.companyId, currency, isActive: true },
          orderBy: { effectiveDate: 'desc' },
        }));
      if (rateRow) {
        currencyRate = Number(rateRow.rate);
      }
    }

    const unitLabel = lease.unit?.unitNumber || '';
    const categoryMap = await resolveChargeCategoryMap(lease.companyId, lease.propertyId);

    const rentChargeType = await findLeaseRentChargeType(lease.companyId, lease.propertyId);
    const deposit = Number(lease.securityDeposit ?? 0);
    const depositChargeType = deposit > 0
      ? await findLeaseDepositChargeType(lease.companyId, lease.propertyId)
      : null;

    const termMonths = lease.leaseTermMonths || (
      lease.startDate && lease.endDate
        ? calcLeaseTermMonths(lease.startDate, lease.endDate)
        : 1
    ) || 1;
    const monthlyRent = Number(lease.rentAmount ?? 0);
    const totalRent = Math.round(monthlyRent * termMonths * 100) / 100;
    const partialAmount = lease.partialAmount != null ? Number(lease.partialAmount) : null;
    // Partially/Fully affects Rent ONLY
    const isRentPartial =
      lease.paymentType === 'partially' &&
      partialAmount != null &&
      partialAmount > 0 &&
      partialAmount < totalRent;

    type PendingLine = {
      chargeTypeId: string;
      chargeType: any;
      description: string;
      quantity: number;
      unitPrice: number;
      amount: number;
      lineTotal: number;
      departmentCenterId?: string | null;
      costCenterId?: string | null;
      isPartialRent?: boolean;
    };
    const BILL_TYPE_BUCKET_LABELS: Record<InvoiceBillType, string> = {
      rental: 'Rental',
      deposit: 'Deposit',
      other: 'Other',
      monthly: 'Monthly',
    };
    type BillTypeBucket = {
      billType: InvoiceBillType;
      label: string;
      lines: PendingLine[];
    };

    const buckets = new Map<InvoiceBillType, BillTypeBucket>();
    const addToBucket = (billType: InvoiceBillType, line: PendingLine) => {
      let bucket = buckets.get(billType);
      if (!bucket) {
        bucket = {
          billType,
          label: BILL_TYPE_BUCKET_LABELS[billType] || 'Other',
          lines: [],
        };
        buckets.set(billType, bucket);
      }
      bucket.lines.push(line);
    };

    // 1. Base Rent (only when Rent category has monthly = false -> Rental Invoice)
    if (monthlyRent > 0 && !isCategoryMonthly(categoryMap, rentChargeType.category)) {
      const rentLineTotal = isRentPartial ? Math.round(partialAmount! * 100) / 100 : totalRent;
      const rentQty = isRentPartial ? 1 : termMonths;
      const rentUnitPrice = isRentPartial ? rentLineTotal : monthlyRent;
      addToBucket('rental', {
        chargeTypeId: rentChargeType.id,
        chargeType: rentChargeType,
        description: isRentPartial
          ? `Rent (Partial Payment) — Unit ${unitLabel}`
          : `Rent (${termMonths} ${termMonths === 1 ? 'month' : 'months'}) — Unit ${unitLabel}`,
        quantity: rentQty,
        unitPrice: rentUnitPrice,
        amount: rentLineTotal,
        lineTotal: rentLineTotal,
        isPartialRent: isRentPartial,
      });
    }

    // 2. Security Deposit (Deposit Invoice ONLY — always 100%, never merged with Other/Rental)
    if (deposit > 0 && depositChargeType && !isCategoryMonthly(categoryMap, depositChargeType.category)) {
      const depTotal = Math.round(deposit * 100) / 100;
      addToBucket('deposit', {
        chargeTypeId: depositChargeType.id,
        chargeType: depositChargeType,
        description: `Security Deposit — Unit ${unitLabel}`,
        quantity: 1,
        unitPrice: depTotal,
        amount: depTotal,
        lineTotal: depTotal,
      });
    }

    // 3. Additional non-monthly leaseCharges (qty = 1 x amount, grouped strictly by Invoice Type)
    const scheduleCharges: any[] = Array.isArray(lease.billingSchedules) ? lease.billingSchedules : [];
    const seenScheduleCtIds = new Set<string>();
    for (const s of scheduleCharges) {
      const ct = s.chargeType;
      if (!ct) continue;
      const codeUpper = (ct.code || '').trim().toUpperCase();
      if (codeUpper === 'RENT' || codeUpper === 'SECURITY_DEPOSIT') continue;
      seenScheduleCtIds.add(s.chargeTypeId);
      const lineBillType = resolveChargeTypeBillType(categoryMap, ct);
      if (lineBillType === 'monthly') continue;

      const amt = Math.round(Number(s.amount ?? 0) * 100) / 100;
      if (amt <= 0) continue;
      addToBucket(lineBillType, {
        chargeTypeId: s.chargeTypeId,
        chargeType: ct,
        description: s.description || (unitLabel ? `${ct.name} — Unit ${unitLabel}` : ct.name),
        quantity: 1,
        unitPrice: amt,
        amount: amt,
        lineTotal: amt,
        departmentCenterId: s.departmentCenterId ?? null,
        costCenterId: s.costCenterId ?? null,
      });
    }

    // 4. Property defaultServiceCharge (only when non-monthly and not already in leaseCharges)
    const defaultServiceCharge = Number(lease.unit?.property?.settings?.defaultServiceCharge ?? 0);
    if (defaultServiceCharge > 0) {
      const scChargeType = await prisma.chargeType.findFirst({
        where: {
          code: { equals: 'SERVICE_CHARGE', mode: 'insensitive' },
          OR: [{ companyId: null }, { companyId: lease.companyId }],
          ...(lease.propertyId ? { AND: [{ OR: [{ propertyId: lease.propertyId }, { propertyId: null }] }] } : {}),
        },
        orderBy: { propertyId: 'desc' },
      });
      if (scChargeType && !seenScheduleCtIds.has(scChargeType.id)) {
        const scBillType = resolveChargeTypeBillType(categoryMap, scChargeType);
        if (scBillType !== 'monthly') {
          const scTotal = Math.round(defaultServiceCharge * 100) / 100;
          addToBucket(scBillType, {
            chargeTypeId: scChargeType.id,
            chargeType: scChargeType,
            description: `Service Charge — Unit ${unitLabel}`,
            quantity: 1,
            unitPrice: scTotal,
            amount: scTotal,
            lineTotal: scTotal,
          });
        }
      }
    }

    if (buckets.size === 0) {
      return created;
    }

    const fallbackCenters = await this.resolveLeaseUnitCenters(lease, rentChargeType, depositChargeType);

    // Pre-fetch GL accounts for any pending line chargeType that needs center resolution via glAccountCode
    const glCodes = new Set<string>();
    for (const bucket of buckets.values()) {
      for (const line of bucket.lines) {
        if (!line.departmentCenterId && !line.costCenterId && !line.chargeType?.departmentCenterId && !line.chargeType?.costCenterId) {
          const code = line.chargeType?.glAccountCode?.trim();
          if (code) glCodes.add(code);
        }
      }
    }
    const glAccounts = glCodes.size > 0
      ? await prisma.glAccount.findMany({
          where: {
            companyId: lease.companyId,
            code: { in: Array.from(glCodes) },
            isActive: true,
            ...(lease.propertyId ? { OR: [{ propertyId: lease.propertyId }, { propertyId: null }] } : {}),
          },
          select: { code: true, propertyId: true, departmentCenterId: true, costCenterId: true },
        })
      : [];

    const resolveBucketCenters = (lines: PendingLine[]): { departmentCenterId: string | null; costCenterId: string | null } => {
      if (lease.departmentCenterId || lease.costCenterId) {
        return {
          departmentCenterId: lease.departmentCenterId ?? null,
          costCenterId: lease.costCenterId ?? null,
        };
      }
      for (const line of lines) {
        if (line.departmentCenterId || line.costCenterId) {
          return {
            departmentCenterId: line.departmentCenterId ?? null,
            costCenterId: line.costCenterId ?? null,
          };
        }
        if (line.chargeType?.departmentCenterId || line.chargeType?.costCenterId) {
          return {
            departmentCenterId: line.chargeType.departmentCenterId ?? null,
            costCenterId: line.chargeType.costCenterId ?? null,
          };
        }
        const glCode = line.chargeType?.glAccountCode?.trim();
        if (glCode) {
          const matches = glAccounts.filter((a) => a.code === glCode);
          const propMatch = lease.propertyId ? matches.find((a) => a.propertyId === lease.propertyId) : undefined;
          const chosen = propMatch || matches[0];
          if (chosen && (chosen.departmentCenterId || chosen.costCenterId)) {
            return {
              departmentCenterId: chosen.departmentCenterId ?? null,
              costCenterId: chosen.costCenterId ?? null,
            };
          }
        }
      }
      return fallbackCenters;
    };

    // Idempotency: check existing non-void invoices already linked to this lease
    const existingInvoices = await prisma.invoice.findMany({
      where: { leaseId: lease.id, status: { not: 'void' } },
      include: { lines: { select: { chargeTypeId: true } } },
    });
    const existingChargeTypeIds = new Set<string>();
    for (const inv of existingInvoices) {
      for (const l of inv.lines) existingChargeTypeIds.add(l.chargeTypeId);
      const patchData: Record<string, any> = {};
      if (inv.status === 'draft') patchData.status = 'issued';
      if (inv.departmentCenterId == null && inv.costCenterId == null && (fallbackCenters.departmentCenterId || fallbackCenters.costCenterId)) {
        patchData.departmentCenterId = fallbackCenters.departmentCenterId;
        patchData.costCenterId = fallbackCenters.costCenterId;
      }
      if (Object.keys(patchData).length > 0) {
        await prisma.invoice.update({ where: { id: inv.id }, data: patchData });
      }
    }

    // Create one direct invoice per non-monthly Invoice Type (Rental -> Deposit -> Other)
    const bucketOrder = (bt: InvoiceBillType) => (bt === 'rental' ? 0 : bt === 'deposit' ? 1 : bt === 'other' ? 2 : 3);
    const sortedBuckets = [...buckets.values()].sort(
      (a, b) => bucketOrder(a.billType) - bucketOrder(b.billType),
    );

    for (const bucket of sortedBuckets) {
      const pendingLines = bucket.lines.filter((l) => !existingChargeTypeIds.has(l.chargeTypeId));
      if (pendingLines.length === 0) continue;

      const subtotal = Math.round(pendingLines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
      const centers = resolveBucketCenters(pendingLines);
      const invoiceNumber = await this.generateInvoiceNumber(lease.companyId, lease.propertyId);

      const hasPartialRent = pendingLines.some((l) => l.isPartialRent);
      const notes = bucket.billType === 'rental'
        ? hasPartialRent
          ? `Base Rent (Partial Payment) — lease ${lease.leaseNumber}`
          : `Base Rent (${termMonths} ${termMonths === 1 ? 'month' : 'months'}) — lease ${lease.leaseNumber}`
        : `${bucket.label} — lease ${lease.leaseNumber}`;

      const inv = await prisma.invoice.create({
        data: {
          companyId: lease.companyId,
          propertyId: lease.propertyId,
          unitId: lease.unitId || null,
          tenantId: lease.tenantId,
          leaseId: lease.id,
          departmentCenterId: centers.departmentCenterId,
          costCenterId: centers.costCenterId,
          invoiceNumber,
          invoiceType: 'invoice',
          billType: bucket.billType,
          status: 'issued',
          invoiceDate,
          dueDate,
          periodFrom: startDate,
          periodTo,
          subtotal,
          taxAmount: 0,
          totalAmount: subtotal,
          paidAmount: 0,
          currency,
          currencyRate,
          notes,
          createdBy: userId,
          lines: {
            create: pendingLines.map((line, idx) => ({
              chargeTypeId: line.chargeTypeId,
              description: line.description,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              discountPct: 0,
              amount: line.amount,
              taxRate: 0,
              taxAmount: 0,
              lineTotal: line.lineTotal,
              sortOrder: idx,
            })),
          },
        },
        include: {
          lines: {
            include: {
              chargeType: {
                select: {
                  code: true,
                  name: true,
                  glAccountCode: true,
                  departmentCenterId: true,
                  costCenterId: true,
                },
              },
            },
          },
          tenant: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      await this._postInvoiceGlAndNotify(inv, lease.companyId, invoiceDate, currency);
      created.push(inv);
      logger.info(`[createFromLease] ${bucket.label} invoice ${invoiceNumber} (${subtotal} ${currency}, ${pendingLines.length} line(s)) for lease ${lease.leaseNumber}`);
    }

    if (created.length > 0) {
      await this.invalidateCompanyCache(lease.companyId);
    }
    return created;
  }

  private async resolveLeaseUnitCenters(
    lease: any,
    rentChargeType?: any,
    depositChargeType?: any,
  ): Promise<{ departmentCenterId: string | null; costCenterId: string | null }> {
    if (lease.departmentCenterId || lease.costCenterId) {
      return {
        departmentCenterId: lease.departmentCenterId ?? null,
        costCenterId: lease.costCenterId ?? null,
      };
    }

    const unitCharges: Array<{ chargeType?: any }> = Array.isArray(lease.unit?.unitCharges)
      ? lease.unit.unitCharges
      : lease.unitId
      ? await prisma.unitCharge.findMany({
          where: { unitId: lease.unitId },
          include: {
            chargeType: {
              select: {
                id: true,
                code: true,
                name: true,
                category: true,
                glAccountCode: true,
                departmentCenterId: true,
                costCenterId: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        })
      : [];

    const scheduleCharges: Array<{ chargeType?: any }> = Array.isArray(lease.billingSchedules)
      ? lease.billingSchedules
      : [];

    const unitAndScheduleCts = [...unitCharges, ...scheduleCharges]
      .map((u) => u.chargeType)
      .filter((ct): ct is NonNullable<typeof ct> => Boolean(ct));

    const codesToLookup = new Set<string>();
    for (const ct of unitAndScheduleCts) {
      if (!ct.departmentCenterId && !ct.costCenterId && ct.glAccountCode?.trim()) {
        codesToLookup.add(ct.glAccountCode.trim());
      }
    }

    const glAccounts =
      codesToLookup.size > 0
        ? await prisma.glAccount.findMany({
            where: {
              companyId: lease.companyId,
              code: { in: Array.from(codesToLookup) },
              isActive: true,
              ...(lease.propertyId
                ? { OR: [{ propertyId: lease.propertyId }, { propertyId: null }] }
                : {}),
            },
            select: {
              code: true,
              propertyId: true,
              departmentCenterId: true,
              costCenterId: true,
            },
          })
        : [];

    const getCtCenters = (ct: any): { departmentCenterId: string | null; costCenterId: string | null } => {
      if (!ct) return { departmentCenterId: null, costCenterId: null };
      if (ct.departmentCenterId || ct.costCenterId) {
        return {
          departmentCenterId: ct.departmentCenterId ?? null,
          costCenterId: ct.costCenterId ?? null,
        };
      }
      const code = ct.glAccountCode?.trim();
      if (code) {
        const matches = glAccounts.filter((a) => a.code === code);
        const propMatch = lease.propertyId ? matches.find((a) => a.propertyId === lease.propertyId) : undefined;
        const chosen = propMatch || matches[0];
        if (chosen && (chosen.departmentCenterId || chosen.costCenterId)) {
          return {
            departmentCenterId: chosen.departmentCenterId ?? null,
            costCenterId: chosen.costCenterId ?? null,
          };
        }
      }
      return { departmentCenterId: null, costCenterId: null };
    };

    const isRentLike = (ct: any) => {
      const code = (ct.code || '').trim().toUpperCase();
      const cat = (ct.category || '').trim().toLowerCase();
      return code === 'RENT' || cat === 'rent';
    };

    for (const ct of unitAndScheduleCts.filter(isRentLike)) {
      const c = getCtCenters(ct);
      if (c.departmentCenterId || c.costCenterId) return c;
    }

    for (const ct of unitAndScheduleCts) {
      const c = getCtCenters(ct);
      if (c.departmentCenterId || c.costCenterId) return c;
    }

    if (rentChargeType?.departmentCenterId || rentChargeType?.costCenterId) {
      return {
        departmentCenterId: rentChargeType.departmentCenterId ?? null,
        costCenterId: rentChargeType.costCenterId ?? null,
      };
    }

    if (depositChargeType?.departmentCenterId || depositChargeType?.costCenterId) {
      return {
        departmentCenterId: depositChargeType.departmentCenterId ?? null,
        costCenterId: depositChargeType.costCenterId ?? null,
      };
    }

    return { departmentCenterId: null, costCenterId: null };
  }

  /**
   * Shared helper: post GL journal + notification + webhook for a directly-created invoice.
   */
  private async _postInvoiceGlAndNotify(invoice: any, companyId: string, invoiceDate: Date, currency: string): Promise<void> {
    try {
      if (await isAccountingIntegrationActive(companyId, invoice.propertyId)) {
        const subtotal    = Number(invoice.subtotal);
        const totalAmount = Number(invoice.totalAmount);
        const taxAmount   = Number(invoice.taxAmount);

        const invDeptId =
          invoice.departmentCenterId ||
          (Array.isArray(invoice.lines)
            ? invoice.lines.find((l: any) => l.chargeType?.departmentCenterId)?.chargeType?.departmentCenterId
            : null) ||
          null;
        const invCcId =
          invoice.costCenterId ||
          (Array.isArray(invoice.lines)
            ? invoice.lines.find((l: any) => l.chargeType?.costCenterId)?.chargeType?.costCenterId
            : null) ||
          null;

        const glLines: Array<{
          accountCode: string;
          debit: number;
          credit: number;
          description?: string;
          departmentCenterId?: string | null;
          costCenterId?: string | null;
        }> = [
          {
            accountCode: '1-2210',
            debit: totalAmount,
            credit: 0,
            description: `AR — ${invoice.invoiceNumber}`,
            departmentCenterId: invDeptId,
            costCenterId: invCcId,
          },
        ];
        const activeLines = Array.isArray(invoice.lines)
          ? invoice.lines.filter((l: any) => Number(l.amount) > 0)
          : [];
        if (activeLines.length > 0) {
          for (const invLine of activeLines) {
            const creditAccountCode = invLine.chargeType?.glAccountCode?.trim() || '4100';
            const lineDesc = invLine.description || invLine.chargeType?.name || 'Revenue';
            glLines.push({
              accountCode: creditAccountCode,
              debit: 0,
              credit: Number(invLine.amount),
              description: `${lineDesc} — ${invoice.invoiceNumber}`,
              departmentCenterId: invLine.chargeType?.departmentCenterId || invDeptId,
              costCenterId: invLine.chargeType?.costCenterId || invCcId,
            });
          }
        } else if (subtotal > 0) {
          glLines.push({
            accountCode: '4100',
            debit: 0,
            credit: subtotal,
            description: `Revenue — ${invoice.invoiceNumber}`,
            departmentCenterId: invDeptId,
            costCenterId: invCcId,
          });
        }
        if (taxAmount > 0) {
          glLines.push({
            accountCode: '2200',
            debit: 0,
            credit: taxAmount,
            description: `Tax Payable — ${invoice.invoiceNumber}`,
            departmentCenterId: invDeptId,
            costCenterId: invCcId,
          });
        }
        await glService.postAutoJournal({
          companyId,
          entryDate: invoiceDate,
          entryType: 'ar_invoice',
          description: `AR Invoice ${invoice.invoiceNumber}`,
          referenceType: 'invoice',
          referenceId: invoice.id,
          propertyId: invoice.propertyId,
          departmentCenterId: invDeptId,
          costCenterId: invCcId,
          lines: glLines,
        });
      }
    } catch (err: any) {
      logger.warn(`[createFromLease] GL auto-journal skipped: ${err.message}`);
    }

    try {
      const tenantName = invoice.tenant
        ? `${invoice.tenant.firstName || ''} ${invoice.tenant.lastName || ''}`.trim()
        : '';
      billingNotifications.invoiceIssued(
        { ...invoice, totalAmount: invoice.totalAmount, currency, companyId, tenantId: invoice.tenantId },
        tenantName,
      );
    } catch (err: any) {
      logger.warn(`[createFromLease] Notification skipped: ${err.message}`);
    }

    try {
      webhookInvoiceIssued(invoice);
    } catch (err: any) {
      logger.warn(`[createFromLease] Webhook skipped: ${err.message}`);
    }
  }

  // ── Auto-Generate from Billing Schedule(s) ──

  /** Single-schedule convenience wrapper around {@link generateFromSchedules}. */
  async generateFromSchedule(scheduleId: string) {
    return this.generateFromSchedules([scheduleId]);
  }

  /**
   * Generates ONE invoice covering every given schedule as its own line item.
   * Callers group schedules that share property + tenant + unit (a unit implies its
   * floor, so matching on unit already covers "same floor, same unit") before calling
   * this — see {@link runBilling}. A schedule that already has an invoice for its
   * current period is skipped; if every schedule in the batch is already invoiced,
   * no invoice is created and this returns null.
   */
  async generateFromSchedules(scheduleIds: string[], asOfDate?: Date) {
    const schedules = await prisma.billingSchedule.findMany({
      where: { id: { in: scheduleIds } },
      include: { chargeType: true, lease: true, tenant: true },
    });
    if (schedules.length === 0) throw AppError.notFound('Billing schedule');

    type LineInput = {
      schedule: (typeof schedules)[number];
      periodFrom: Date;
      periodTo: Date;
      nextBillingDate: Date;
      nextPeriodFrom: Date;
      rollPreStart: Date;
      rollPreEnd: Date;
      quantity: number;
      unitPrice: number;
      usageAmount: number;
      maintenanceFee: number;
      amount: number;
      taxRate: number;
      taxAmount: number;
      lineTotal: number;
      isMeterMaintOnly: boolean;
    };
    type SkippedScheduleUpdate = {
      scheduleId: string;
      nextBillingDate: Date;
      nextPeriodFrom: Date;
      endDate: Date | null;
      rollPreStart: Date | null;
      rollPreEnd: Date | null;
    };
    const lineInputs: LineInput[] = [];
    const skippedUpdates: SkippedScheduleUpdate[] = [];

    const billPeriodMap = await billingSchedulesService.getBillPeriodMap(schedules.map((s) => s.id));

    // Batch-load live Meter Setup maintenance fees for non-lighting meter schedules
    // (Lighting meters store Total Watt in maintenanceFee and must never be charged meter maintenance fee)
    const meterPropIds = [...new Set(schedules.filter((s) => Boolean((s as any).meterNo)).map((s) => s.propertyId))];
    const meterMaintExact = new Map<string, number>();
    const meterMaintStripped = new Map<string, number>();
    if (meterPropIds.length > 0) {
      const setups = await prisma.meterSetup.findMany({
        where: {
          companyId: schedules[0].companyId,
          propertyId: { in: meterPropIds },
          isActive: true,
          meterType: { not: 'lighting' },
        },
        select: { propertyId: true, meterNo: true, maintenanceFee: true },
        orderBy: [{ updatedAt: 'desc' }],
      });
      for (const ms of setups) {
        const fee = Math.round(Math.max(0, Number(ms.maintenanceFee ?? 0)) * 100) / 100;
        const mKey = ms.meterNo.trim().toLowerCase();
        if (!mKey) continue;
        const exactKey = `${ms.propertyId}|${mKey}`;
        if (!meterMaintExact.has(exactKey)) meterMaintExact.set(exactKey, fee);
        const stripped = mKey.replace(/^0+/, '');
        if (stripped && stripped !== mKey) {
          const strippedKey = `${ms.propertyId}|${stripped}`;
          if (!meterMaintStripped.has(strippedKey)) meterMaintStripped.set(strippedKey, fee);
        }
      }
    }
    const lookupLiveMaintFee = (propId: string, meterNo: string | null | undefined): number => {
      const mKey = String(meterNo ?? '').trim().toLowerCase();
      if (!mKey) return 0;
      const exact = meterMaintExact.get(`${propId}|${mKey}`);
      if (exact !== undefined) return exact;
      const stripped = mKey.replace(/^0+/, '');
      return stripped ? (meterMaintStripped.get(`${propId}|${stripped}`) ?? 0) : 0;
    };

    // Pre-fetch all active tax configs for this company once before the loop
    // so getApplicableRate() is resolved in-memory instead of hitting the DB per schedule
    const allTaxConfigs = await prisma.taxConfiguration.findMany({
      where: { companyId: schedules[0].companyId, isActive: true },
      orderBy: { effectiveFrom: 'desc' },
    });

    const resolveRate = (chargeTypeCode: string, invoiceDate: Date): number => {
      const specific = allTaxConfigs.find(c =>
        c.effectiveFrom <= invoiceDate &&
        (!c.effectiveTo || c.effectiveTo >= invoiceDate) &&
        c.appliesTo.length > 0 && c.appliesTo.includes(chargeTypeCode)
      );
      if (specific) return Number(specific.taxRate);
      const general = allTaxConfigs.find(c =>
        c.effectiveFrom <= invoiceDate &&
        (!c.effectiveTo || c.effectiveTo >= invoiceDate) &&
        c.appliesTo.length === 0
      );
      return general ? Number(general.taxRate) : 0;
    };

    for (const schedule of schedules) {
      const computedPeriod = billingSchedulesService.computeScheduleBillingPeriod({
        billingCycle: schedule.billingCycle,
        billingDay: schedule.billingDay,
        startDate: schedule.startDate,
        endDate: schedule.endDate,
        nextBillingDate: schedule.nextBillingDate!,
        meterNo: (schedule as any).meterNo ?? null,
      });
      const savedBp = billPeriodMap.get(schedule.id);
      const hasCustomBillPeriod = Boolean(savedBp?.currentBillStartDate && savedBp?.currentBillEndDate);
      const periodFrom = hasCustomBillPeriod ? new Date(savedBp!.currentBillStartDate!) : computedPeriod.periodFrom;
      const periodTo = hasCustomBillPeriod ? new Date(savedBp!.currentBillEndDate!) : computedPeriod.periodTo;
      const { nextBillingDate, nextPeriodFrom } = computedPeriod;

      // Idempotency: check if this schedule already has an invoice for this period.
      // Match first by exact billingScheduleId on the invoice line (so multiple meters or
      // schedules on the same unit sharing a chargeTypeId never block each other), with a
      // fallback for legacy invoice lines where billingScheduleId is null.
      const isPerItemSchedule = Boolean(
        (schedule as any).meterNo || schedule.description?.startsWith('Lighting Meter ('),
      );
      const existing = await prisma.invoice.findFirst({
        where: {
          tenantId: schedule.tenantId,
          propertyId: schedule.propertyId,
          unitId: schedule.unitId,
          periodFrom,
          invoiceType: 'invoice',
          status: { not: 'void' },
          lines: {
            some: {
              periodFrom,
              OR: [
                { billingScheduleId: schedule.id },
                {
                  billingScheduleId: null,
                  chargeTypeId: schedule.chargeTypeId,
                  ...(isPerItemSchedule && schedule.description?.trim()
                    ? { description: schedule.description.trim() }
                    : {}),
                },
              ],
            },
          },
        },
      });
      if (existing) {
        logger.warn(
          `Invoice already exists for schedule ${schedule.id} period ${periodFrom.toISOString()}, skipping invoice creation and advancing nextBillingDate to ${nextBillingDate.toISOString().split('T')[0]}`,
        );
        skippedUpdates.push({
          scheduleId: schedule.id,
          nextBillingDate,
          nextPeriodFrom,
          endDate: schedule.endDate,
          rollPreStart: hasCustomBillPeriod ? savedBp!.currentBillStartDate! : null,
          rollPreEnd: hasCustomBillPeriod ? savedBp!.currentBillEndDate! : null,
        });
        continue;
      }

      const isMeterMaintOnly =
        (schedule.chargeType?.code || '').trim().toUpperCase() === METER_MAINTENANCE_CHARGE_CODE;
      const liveMaintFee = (schedule as any).meterNo
        ? lookupLiveMaintFee(schedule.propertyId, (schedule as any).meterNo)
        : 0;

      let lineQuantity: number;
      let lineUnitPrice: number;
      let usageAmount: number;
      let maintenanceFee: number;

      if (isMeterMaintOnly) {
        lineQuantity = 0;
        lineUnitPrice = 0;
        usageAmount = 0;
        maintenanceFee =
          liveMaintFee > 0
            ? liveMaintFee
            : Math.round(Math.max(0, Number(schedule.amount)) * 100) / 100;
      } else {
        const scheduleQty = Number(schedule.quantity) || 1;
        lineQuantity = scheduleQty;
        usageAmount = Math.round(Number(schedule.amount) * scheduleQty * 100) / 100;
        if (schedule.isProrated && schedule.invoiceCount === 0 && schedule.prorateStart) {
          usageAmount =
            Math.round(
              this.calculateProratedAmount(usageAmount, schedule.prorateStart, periodTo, schedule.billingCycle) * 100,
            ) / 100;
        }
        lineUnitPrice = lineQuantity ? usageAmount / lineQuantity : usageAmount;
        maintenanceFee = liveMaintFee;
      }

      const amount = Math.round((usageAmount + maintenanceFee) * 100) / 100;

      // Resolve tax rate from pre-fetched configs (no DB call)
      const taxRate = resolveRate(schedule.chargeType.code, periodFrom);
      const taxAmount = Math.round(amount * taxRate * 100) / 100;
      lineInputs.push({
        schedule,
        periodFrom,
        periodTo,
        nextBillingDate,
        nextPeriodFrom,
        rollPreStart: periodFrom,
        rollPreEnd: periodTo,
        quantity: lineQuantity,
        unitPrice: lineUnitPrice,
        usageAmount,
        maintenanceFee,
        amount,
        taxRate,
        taxAmount,
        lineTotal: Math.round((amount + taxAmount) * 100) / 100,
        isMeterMaintOnly,
      });
    }

    const rollSchedulePeriodDates = async (
      db: Pick<typeof prisma, '$executeRaw'>,
      entries: Array<{ scheduleId: string; preStart: Date | null; preEnd: Date | null }>,
    ) => {
      if (entries.length === 0) return;
      for (const e of entries) {
        if (e.preStart && e.preEnd) {
          const preStartIso = e.preStart.toISOString().split('T')[0];
          const preEndIso = e.preEnd.toISOString().split('T')[0];
          await db.$executeRaw`
            UPDATE "billing_schedules"
            SET "pre_bill_start_date" = ${preStartIso}::date,
                "pre_bill_end_date" = ${preEndIso}::date,
                "current_bill_start_date" = NULL,
                "current_bill_end_date" = NULL
            WHERE "id" = ${e.scheduleId}::uuid
          `;
        } else {
          await db.$executeRaw`
            UPDATE "billing_schedules"
            SET "current_bill_start_date" = NULL,
                "current_bill_end_date" = NULL
            WHERE "id" = ${e.scheduleId}::uuid
          `;
        }
      }
    };

    // Ensure optional period columns exist before entering any transaction
    await billingSchedulesService.ensureBillPeriodColumns().catch((err: any) => {
      logger.warn(`ensureBillPeriodColumns warning: ${err.message}`);
    });

    const snapshotMap = new Map(schedules.map((s) => [s.id, s]));

    if (lineInputs.length === 0) {
      if (skippedUpdates.length > 0) {
        const skipIds = [...new Set(skippedUpdates.map((s) => s.scheduleId))].sort();
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT id FROM billing_schedules
            WHERE id = ANY(${skipIds}::uuid[])
            ORDER BY id
            FOR UPDATE
          `;
          const liveRows = await tx.billingSchedule.findMany({
            where: { id: { in: skipIds } },
            select: { id: true, status: true, invoiceCount: true, nextBillingDate: true },
          });
          const liveById = new Map(liveRows.map((r) => [r.id, r]));
          const activeSkipped = skippedUpdates.filter((s) => {
            const snap = snapshotMap.get(s.scheduleId);
            const live = liveById.get(s.scheduleId);
            return Boolean(
              snap &&
                live &&
                live.status === 'active' &&
                live.invoiceCount === snap.invoiceCount &&
                (live.nextBillingDate?.getTime() ?? null) === (snap.nextBillingDate?.getTime() ?? null),
            );
          });
          for (const s of activeSkipped) {
            const isCompleted = Boolean(s.endDate && s.nextPeriodFrom > s.endDate);
            await tx.billingSchedule.update({
              where: { id: s.scheduleId },
              data: {
                nextBillingDate: isCompleted ? null : s.nextBillingDate,
                isProrated: false,
                status: isCompleted ? 'completed' : 'active',
              },
            });
          }
          await rollSchedulePeriodDates(
            tx,
            activeSkipped.map((s) => ({
              scheduleId: s.scheduleId,
              preStart: s.rollPreStart,
              preEnd: s.rollPreEnd,
            })),
          );
        });
      }
      return null;
    }

    const first = lineInputs[0].schedule;
    let isTemporary = lineInputs.some(l => Boolean((l.schedule as any).isTemporary));
    if (!isTemporary) {
      try {
        const schedIds = lineInputs.map(l => l.schedule.id);
        const tempRows = await prisma.$queryRaw<Array<{ is_temporary: boolean }>>`
          SELECT "is_temporary" FROM "billing_schedules" WHERE "id" = ANY(${schedIds}::uuid[])
        `;
        isTemporary = tempRows.some(r => Boolean(r.is_temporary));
      } catch (_e) {}
    }

    // Get grace period (prefer property-scoped penalty configuration)
    const penaltyConfig =
      (first.propertyId
        ? await prisma.penaltyConfiguration.findFirst({
            where: { companyId: first.companyId, propertyId: first.propertyId, isActive: true },
            orderBy: { createdAt: 'desc' },
          })
        : null) ??
      (await prisma.penaltyConfiguration.findFirst({
        where: { companyId: first.companyId, propertyId: null, isActive: true },
        orderBy: { createdAt: 'desc' },
      }));

    const departmentCenterId =
      lineInputs.find((l) => l.schedule.departmentCenterId)?.schedule.departmentCenterId ||
      first.departmentCenterId ||
      lineInputs.find((l) => l.schedule.chargeType?.departmentCenterId)?.schedule.chargeType?.departmentCenterId ||
      null;
    const costCenterId =
      lineInputs.find((l) => l.schedule.costCenterId)?.schedule.costCenterId ||
      first.costCenterId ||
      lineInputs.find((l) => l.schedule.chargeType?.costCenterId)?.schedule.chargeType?.costCenterId ||
      null;

    let scheduleCurrencyRate: number | null = null;
    if (first.companyId && first.currency) {
      const rateRow =
        (first.propertyId
          ? await prisma.currencyRate.findFirst({
              where: { companyId: first.companyId, propertyId: first.propertyId, currency: first.currency, isActive: true },
              orderBy: { effectiveDate: 'desc' },
            })
          : null) ||
        (await prisma.currencyRate.findFirst({
          where: { companyId: first.companyId, currency: first.currency, isActive: true },
          orderBy: { effectiveDate: 'desc' },
        }));
      if (rateRow) {
        scheduleCurrencyRate = Number(rateRow.rate);
      }
    }

    const schedCategoryMap = await resolveChargeCategoryMap(first.companyId, first.propertyId);

    const allTargetScheduleIds = [
      ...new Set([
        ...lineInputs.map((l) => l.schedule.id),
        ...skippedUpdates.map((s) => s.scheduleId),
      ]),
    ].sort();

    // Atomically lock schedules, verify none were already invoiced by a concurrent billing run,
    // create the invoice + lines, advance schedules, and roll period dates in one transaction.
    const txResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM billing_schedules
        WHERE id = ANY(${allTargetScheduleIds}::uuid[])
        ORDER BY id
        FOR UPDATE
      `;

      const liveRows = await tx.billingSchedule.findMany({
        where: { id: { in: allTargetScheduleIds } },
        select: { id: true, status: true, invoiceCount: true, nextBillingDate: true },
      });
      const liveById = new Map(liveRows.map((r) => [r.id, r]));

      const isStillUnchanged = (scheduleId: string) => {
        const snap = snapshotMap.get(scheduleId);
        const live = liveById.get(scheduleId);
        return Boolean(
          snap &&
            live &&
            live.status === 'active' &&
            live.invoiceCount === snap.invoiceCount &&
            (live.nextBillingDate?.getTime() ?? null) === (snap.nextBillingDate?.getTime() ?? null),
        );
      };

      const activeLineInputs = lineInputs.filter((l) => isStillUnchanged(l.schedule.id));
      const activeSkippedUpdates = skippedUpdates.filter((s) => isStillUnchanged(s.scheduleId));

      if (activeLineInputs.length === 0) {
        for (const s of activeSkippedUpdates) {
          const isCompleted = Boolean(s.endDate && s.nextPeriodFrom > s.endDate);
          await tx.billingSchedule.update({
            where: { id: s.scheduleId },
            data: {
              nextBillingDate: isCompleted ? null : s.nextBillingDate,
              isProrated: false,
              status: isCompleted ? 'completed' : 'active',
            },
          });
        }
        await rollSchedulePeriodDates(
          tx,
          activeSkippedUpdates.map((s) => ({
            scheduleId: s.scheduleId,
            preStart: s.rollPreStart,
            preEnd: s.rollPreEnd,
          })),
        );
        return null;
      }

      const periodFrom = activeLineInputs.reduce(
        (min, l) => (l.periodFrom < min ? l.periodFrom : min),
        activeLineInputs[0].periodFrom,
      );
      const invoiceDate = asOfDate ?? periodFrom;
      const periodTo = activeLineInputs.reduce(
        (max, l) => (l.periodTo > max ? l.periodTo : max),
        activeLineInputs[0].periodTo,
      );
      const dueDate = activeLineInputs.reduce((min, l) => {
        const d = new Date(invoiceDate);
        d.setUTCDate(d.getUTCDate() + l.schedule.paymentDueDays);
        return d < min ? d : min;
      }, (() => {
        const d = new Date(invoiceDate);
        d.setUTCDate(d.getUTCDate() + activeLineInputs[0].schedule.paymentDueDays);
        return d;
      })());
      const leaseId = activeLineInputs.every((l) => l.schedule.leaseId === first.leaseId)
        ? first.leaseId
        : null;

      const txSubtotal = Math.round(activeLineInputs.reduce((sum, l) => sum + l.amount, 0) * 100) / 100;
      const txTaxAmount = Math.round(activeLineInputs.reduce((sum, l) => sum + l.taxAmount, 0) * 100) / 100;
      const txTotalAmount = Math.round((txSubtotal + txTaxAmount) * 100) / 100;

      const txInvoiceNumber = isTemporary
        ? await this.generateTempInvoiceNumber(first.companyId, first.propertyId)
        : await this.generateInvoiceNumber(first.companyId, first.propertyId);

      const schedBillType = resolveInvoiceBillType(
        schedCategoryMap,
        activeLineInputs.map((l) => l.schedule.chargeType),
      );
      const scheduleNotes = Array.from(
        new Set(
          activeLineInputs
            .map((l) => (l.schedule.description || '').trim())
            .filter(Boolean),
        ),
      ).join(', ') || null;

      const createdInvoice = await tx.invoice.create({
        data: {
          companyId: first.companyId,
          propertyId: first.propertyId,
          unitId: first.unitId,
          tenantId: first.tenantId,
          leaseId,
          departmentCenterId,
          costCenterId,
          invoiceNumber: txInvoiceNumber,
          invoiceType: 'invoice',
          billType: schedBillType,
          status: 'issued',
          invoiceDate,
          dueDate,
          periodFrom,
          periodTo,
          subtotal: txSubtotal,
          taxAmount: txTaxAmount,
          totalAmount: txTotalAmount,
          paidAmount: 0,
          currency: first.currency,
          currencyRate: scheduleCurrencyRate,
          gracePeriodDays: penaltyConfig?.gracePeriodDays || 0,
          notes: scheduleNotes,
          lines: {
            create: activeLineInputs.map((l, idx) => ({
              chargeTypeId: l.schedule.chargeTypeId,
              description: l.schedule.description?.trim() || l.schedule.chargeType.name,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              maintenanceFee: l.maintenanceFee,
              amount: l.amount,
              taxRate: l.taxRate,
              taxAmount: l.taxAmount,
              lineTotal: l.lineTotal,
              periodFrom: l.periodFrom,
              periodTo: l.periodTo,
              sortOrder: idx,
              billingScheduleId: l.schedule.id,
            })),
          },
        },
      });

      for (const l of activeLineInputs) {
        const nextDate = l.nextBillingDate;
        const scheduleEndDate = l.schedule.endDate;
        const isCompleted = Boolean(scheduleEndDate && l.nextPeriodFrom > scheduleEndDate);
        await tx.billingSchedule.update({
          where: { id: l.schedule.id },
          data: {
            nextBillingDate: isCompleted ? null : nextDate,
            lastInvoicedAt: new Date(),
            invoiceCount: { increment: 1 },
            isProrated: false,
            status: isCompleted ? 'completed' : 'active',
          },
        });
      }

      for (const s of activeSkippedUpdates) {
        const isCompleted = Boolean(s.endDate && s.nextPeriodFrom > s.endDate);
        await tx.billingSchedule.update({
          where: { id: s.scheduleId },
          data: {
            nextBillingDate: isCompleted ? null : s.nextBillingDate,
            isProrated: false,
            status: isCompleted ? 'completed' : 'active',
          },
        });
      }

      await rollSchedulePeriodDates(tx, [
        ...activeLineInputs.map((l) => ({
          scheduleId: l.schedule.id,
          preStart: l.rollPreStart,
          preEnd: l.rollPreEnd,
        })),
        ...activeSkippedUpdates.map((s) => ({
          scheduleId: s.scheduleId,
          preStart: s.rollPreStart,
          preEnd: s.rollPreEnd,
        })),
      ]);

      return {
        invoice: createdInvoice,
        activeLineInputs,
        invoiceNumber: txInvoiceNumber,
        invoiceDate,
        subtotal: txSubtotal,
        taxAmount: txTaxAmount,
        totalAmount: txTotalAmount,
      };
    });

    if (!txResult) {
      return null;
    }

    const { invoice, activeLineInputs: billedLineInputs, invoiceNumber, invoiceDate, subtotal, taxAmount, totalAmount } = txResult;

    // GL auto-posting: Dr AR (linked to Invoice Dept/CC) / Cr per ChargeType GL Account / Cr Tax Payable
    if (await isAccountingIntegrationActive(first.companyId, first.propertyId)) {
      const glLines: Array<{
        accountCode: string;
        debit: number;
        credit: number;
        description?: string;
        departmentCenterId?: string | null;
        costCenterId?: string | null;
      }> = [
        {
          accountCode: '1-2210',
          debit: totalAmount,
          credit: 0,
          description: `AR — ${invoiceNumber}`,
          departmentCenterId,
          costCenterId,
        },
      ];
      const activeScheduleLines = billedLineInputs.filter((l) => l.amount > 0);
      if (activeScheduleLines.length > 0) {
        const hasAnyMaintFee = activeScheduleLines.some((l) => l.maintenanceFee > 0);
        const meterMaintCt = hasAnyMaintFee
          ? await chargeTypesService.ensureMeterMaintenanceChargeType(first.companyId, first.propertyId)
          : null;

        for (const l of activeScheduleLines) {
          const creditAccountCode = l.schedule.chargeType?.glAccountCode?.trim() || '4100';
          const lineDesc = l.schedule.description || l.schedule.chargeType?.name || 'Revenue';

          if (l.usageAmount > 0) {
            glLines.push({
              accountCode: creditAccountCode,
              debit: 0,
              credit: l.usageAmount,
              description: `${lineDesc} — ${invoiceNumber}`,
              departmentCenterId:
                l.schedule.departmentCenterId ||
                l.schedule.chargeType?.departmentCenterId ||
                departmentCenterId,
              costCenterId:
                l.schedule.costCenterId ||
                l.schedule.chargeType?.costCenterId ||
                costCenterId,
            });
          }

          if (l.maintenanceFee > 0) {
            const maintAccountCode =
              (l.isMeterMaintOnly
                ? l.schedule.chargeType?.glAccountCode?.trim()
                : meterMaintCt?.glAccountCode?.trim()) ||
              l.schedule.chargeType?.glAccountCode?.trim() ||
              '4100';
            const maintLabel = meterMaintCt?.name || 'Meter Maintenance Fee';
            glLines.push({
              accountCode: maintAccountCode,
              debit: 0,
              credit: l.maintenanceFee,
              description: l.isMeterMaintOnly
                ? `${lineDesc} — ${invoiceNumber}`
                : `${maintLabel} (${lineDesc}) — ${invoiceNumber}`,
              departmentCenterId:
                (l.isMeterMaintOnly
                  ? l.schedule.departmentCenterId || l.schedule.chargeType?.departmentCenterId
                  : meterMaintCt?.departmentCenterId) ||
                l.schedule.departmentCenterId ||
                l.schedule.chargeType?.departmentCenterId ||
                departmentCenterId,
              costCenterId:
                (l.isMeterMaintOnly
                  ? l.schedule.costCenterId || l.schedule.chargeType?.costCenterId
                  : meterMaintCt?.costCenterId) ||
                l.schedule.costCenterId ||
                l.schedule.chargeType?.costCenterId ||
                costCenterId,
            });
          }
        }
      } else if (subtotal > 0) {
        glLines.push({
          accountCode: '4100',
          debit: 0,
          credit: subtotal,
          description: `Revenue — ${invoiceNumber}`,
          departmentCenterId,
          costCenterId,
        });
      }
      if (taxAmount > 0) {
        glLines.push({
          accountCode: '2200',
          debit: 0,
          credit: taxAmount,
          description: `Tax Payable — ${invoiceNumber}`,
          departmentCenterId,
          costCenterId,
        });
      }
      await glService.postAutoJournal({
        companyId: first.companyId,
        entryDate: invoiceDate,
        entryType: 'ar_invoice',
        description: `AR Invoice ${invoiceNumber}`,
        referenceType: 'invoice',
        referenceId: invoice.id,
        propertyId: first.propertyId,
        departmentCenterId,
        costCenterId,
        lines: glLines,
      });
    }

    // Send notification
    const tenantName = first.tenant
      ? `${first.tenant.firstName || ''} ${first.tenant.lastName || ''}`.trim()
      : '';
    billingNotifications.invoiceIssued({
      ...invoice, companyId: first.companyId, tenantId: first.tenantId,
      totalAmount: invoice.totalAmount, currency: first.currency,
    }, tenantName);

    logger.info(`Generated invoice ${invoiceNumber} for ${lineInputs.length} schedule(s) [${lineInputs.map(l => l.schedule.id).join(', ')}] (${totalAmount} ${first.currency})`);
    webhookInvoiceIssued({ ...invoice, companyId: first.companyId, tenantId: first.tenantId, currency: first.currency });
    await this.invalidateCompanyCache(first.companyId);
    return invoice;
  }

  /**
   * Groups due schedules by property + tenant + unit + Invoice Type (billType) and generates
   * one consolidated sale invoice per Invoice Type group. Used by both the manual "Run Billing"
   * endpoint and the daily billing cron so their behavior stays identical.
   */
  async runBilling(
    dueSchedules: Array<{
      id: string;
      companyId?: string;
      propertyId: string;
      tenantId: string;
      unitId: string | null;
      isTemporary?: boolean;
      chargeType?: { code?: string | null; category?: string | null } | null;
    }>,
    asOfDate?: Date,
  ) {
    // Hydrate companyId/chargeType if a caller passed minimal schedule stubs
    const missingMetaIds = dueSchedules.filter((s) => !s.companyId || !s.chargeType).map((s) => s.id);
    const hydratedById = new Map<string, { companyId: string; chargeType: { code: string; category: string } }>();
    if (missingMetaIds.length > 0) {
      const rows = await prisma.billingSchedule.findMany({
        where: { id: { in: missingMetaIds } },
        select: { id: true, companyId: true, chargeType: { select: { code: true, category: true } } },
      });
      for (const r of rows) hydratedById.set(r.id, { companyId: r.companyId, chargeType: r.chargeType });
    }

    const catMapCache = new Map<string, Awaited<ReturnType<typeof resolveChargeCategoryMap>>>();
    const groups = new Map<string, string[]>();
    for (const s of dueSchedules) {
      const meta = hydratedById.get(s.id);
      const compId = s.companyId || meta?.companyId;
      const ct = s.chargeType || meta?.chargeType || null;
      let billType: InvoiceBillType = 'other';
      if (compId) {
        const cacheKey = `${compId}|${s.propertyId}`;
        let catMap = catMapCache.get(cacheKey);
        if (!catMap) {
          catMap = await resolveChargeCategoryMap(compId, s.propertyId);
          catMapCache.set(cacheKey, catMap);
        }
        billType = resolveChargeTypeBillType(catMap, ct);
      }
      const key = `${s.propertyId}|${s.tenantId}|${s.unitId ?? 'none'}|${s.isTemporary ? 'tmp' : 'reg'}|${billType}`;
      const ids = groups.get(key);
      if (ids) ids.push(s.id); else groups.set(key, [s.id]);
    }

    let generated = 0;
    const errors: string[] = [];

    for (const scheduleIds of groups.values()) {
      try {
        const invoice = await this.generateFromSchedules(scheduleIds, asOfDate);
        if (invoice) generated++;
      } catch (err: any) {
        errors.push(`Schedules ${scheduleIds.join(', ')}: ${err.message}`);
      }
    }

    return { processed: dueSchedules.length, generated, errors };
  }

  // ── Void ────────────────────────────────────

  async void(id: string, companyId: string, reason: string, userId: string) {
    // Row-lock invoice inside a transaction so a concurrent void or receipt allocation
    // cannot race and leave a voided invoice with payments or double-reversed schedules/GL.
    const { invoice, voidedInvoice } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM invoices
        WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;

      const lockedInvoice = await tx.invoice.findFirst({
        where: { id, companyId },
        include: {
          lines: {
            include: {
              chargeType: { select: { code: true, category: true } },
            },
          },
        },
      });
      if (!lockedInvoice) throw AppError.notFound('Invoice');
      if (
        Number(lockedInvoice.paidAmount) > 0 ||
        !['draft', 'issued', 'sent', 'overdue'].includes(lockedInvoice.status)
      ) {
        throw AppError.validation(
          'Can only void unpaid draft, issued, sent, or overdue invoices. Use credit note for paid invoices.',
        );
      }

      const updated = await tx.invoice.update({
        where: { id },
        data: {
          status: 'void',
          voidedAt: new Date(),
          voidedBy: userId,
          voidReason: reason,
        },
      });

      return { invoice: lockedInvoice, voidedInvoice: updated };
    });

    const isDraftInvoice = invoice.status === 'draft';

    // 1. Reverse posted GL journal entry(s) for this invoice (drafts have no GL entries)
    if (!isDraftInvoice) {
      try {
        const postedJournals = await prisma.journalEntry.findMany({
          where: {
            companyId,
            referenceType: 'invoice',
            referenceId: invoice.id,
            status: 'posted',
            isReversal: false,
          },
        });
        for (const je of postedJournals) {
          await glService.reverseJournalEntry(je.id, companyId, userId);
          logger.info(`Reversed GL journal ${je.journalNumber} for voided invoice ${invoice.invoiceNumber}`);
        }
      } catch (err: any) {
        logger.error(`Failed to reverse GL journal for voided invoice ${invoice.invoiceNumber}: ${err.message}`);
      }
    }

    // 2. If this invoice was generated from Billing Schedule(s), restore each schedule's nextBillingDate
    //    back to the date before the invoice was generated.
    const updatedScheduleIds = new Set<string>();
    if (!isDraftInvoice) {
      try {
        const scheduleLines = invoice.lines.filter((l) => l.periodFrom != null || l.billingScheduleId != null);
        if (scheduleLines.length > 0) {
          const directScheduleIds = Array.from(
            new Set(
              scheduleLines
                .map((l) => l.billingScheduleId)
                .filter((sid): sid is string => Boolean(sid)),
            ),
          );
          const candidateSchedules = await prisma.billingSchedule.findMany({
            where: {
              companyId,
              status: { not: 'cancelled' },
              OR: [
                ...(directScheduleIds.length > 0 ? [{ id: { in: directScheduleIds } }] : []),
                {
                  propertyId: invoice.propertyId,
                  tenantId: invoice.tenantId,
                  unitId: invoice.unitId,
                  chargeTypeId: { in: scheduleLines.map((l) => l.chargeTypeId) },
                },
              ],
            },
          });

          for (const line of scheduleLines) {
            const linePeriodFrom = line.periodFrom ?? invoice.periodFrom;
            if (!linePeriodFrom) continue;

            const directMatch = line.billingScheduleId
              ? candidateSchedules.find((s) => s.id === line.billingScheduleId && !updatedScheduleIds.has(s.id))
              : undefined;

            const matches = candidateSchedules.filter(
              (s) => s.chargeTypeId === line.chargeTypeId && !updatedScheduleIds.has(s.id),
            );

            const matched =
              directMatch ||
              matches.find((s) => invoice.leaseId && s.leaseId === invoice.leaseId && s.description === line.description && (s.invoiceCount || 0) > 0) ||
              matches.find((s) => s.description === line.description && (s.invoiceCount || 0) > 0) ||
              matches.find((s) => invoice.leaseId && s.leaseId === invoice.leaseId && s.description === line.description) ||
              matches.find((s) => invoice.leaseId && s.leaseId === invoice.leaseId && (s.invoiceCount || 0) > 0) ||
              matches.find((s) => s.description === line.description) ||
              matches.find((s) => (s.invoiceCount || 0) > 0) ||
              matches[0];

            if (!matched) continue;

            const isMeterSchedule = Boolean((matched as any).meterNo);
            let restoredNextBillingDate: Date;
            if (isMeterSchedule) {
              // Only reopen the meter schedule if it still represents the voided invoice's period
              // (avoid overwriting a later month's already-imported meter schedule).
              const sameMeterPeriod =
                matched.startDate.toISOString().slice(0, 10) === linePeriodFrom.toISOString().slice(0, 10);
              if (!sameMeterPeriod) {
                continue;
              }
              restoredNextBillingDate = new Date(invoice.invoiceDate);
            } else {
              const nextCycleAfterLine = this.computeNextBillingDate(linePeriodFrom, matched.billingDay, matched.billingCycle);
              const isSingleCycleArrears = matched.billingCycle !== 'monthly'
                && matched.endDate != null
                && linePeriodFrom.getTime() === new Date(matched.startDate).getTime()
                && nextCycleAfterLine > new Date(matched.endDate);
              restoredNextBillingDate = matched.billingCycle === 'monthly'
                ? nextCycleAfterLine
                : isSingleCycleArrears
                  ? new Date(matched.endDate!)
                  : linePeriodFrom;
            }
            if (matched.nextBillingDate == null || restoredNextBillingDate < matched.nextBillingDate) {
              const newInvoiceCount = Math.max(0, (matched.invoiceCount || 0) - 1);
              await prisma.billingSchedule.update({
                where: { id: matched.id },
                data: {
                  nextBillingDate: restoredNextBillingDate,
                  invoiceCount: newInvoiceCount,
                  isProrated: newInvoiceCount === 0 && matched.prorateStart != null ? true : matched.isProrated,
                  status: matched.status === 'completed' ? 'active' : matched.status,
                },
              });
              updatedScheduleIds.add(matched.id);
              logger.info(
                `Restored schedule ${matched.id} nextBillingDate to ${restoredNextBillingDate.toISOString().split('T')[0]} after voiding invoice ${invoice.invoiceNumber}`,
              );
            }
          }
        }
      } catch (err: any) {
        logger.error(`Failed to restore billing schedule nextBillingDate for voided invoice ${invoice.invoiceNumber}: ${err.message}`);
      }
    }

    // 3. Reconcile partially-paid (non-monthly) lease Rent schedule when a Rent invoice is voided
    const hasVoidedRentLine = invoice.lines.some((l) => {
      const code = (l.chargeType?.code || '').trim().toUpperCase();
      const cat = (l.chargeType?.category || '').trim().toLowerCase();
      return code === 'RENT' || cat === 'rent';
    });
    if (!isDraftInvoice && hasVoidedRentLine && invoice.invoiceType === 'invoice') {
      try {
        await billingSchedulesService.reconcilePartialRentScheduleForInvoice({
          companyId,
          leaseId: invoice.leaseId,
          tenantId: invoice.tenantId,
          unitId: invoice.unitId,
          propertyId: invoice.propertyId,
          invoiceId: invoice.id,
          mode: 'invoice_voided',
          alreadyRestoredScheduleIds: updatedScheduleIds,
        });
      } catch (err: any) {
        logger.error(`Failed to reconcile partial-rent schedule after voiding invoice ${invoice.invoiceNumber}: ${err.message}`);
      }
    }

    await this.invalidateCompanyCache(companyId);
    return voidedInvoice;
  }

  // ── Credit Note ─────────────────────────────

  async createCreditNote(originalId: string, companyId: string, dto: Record<string, unknown>, userId: string) {
    const lines = dto.lines as Array<{
      chargeTypeId: string; description: string; quantity?: number; unitPrice: number; taxRate?: number;
    }>;
    if (!Array.isArray(lines) || lines.length === 0) {
      throw AppError.validation('At least one line item is required for a credit note');
    }

    let subtotal = 0;
    let totalTax = 0;
    const lineData = lines.map((line, idx) => {
      const qty = line.quantity || 1;
      const amount = Math.round(qty * line.unitPrice * 100) / 100;
      const taxRate = line.taxRate || 0;
      const taxAmount = Math.round(amount * taxRate * 100) / 100;
      subtotal += amount;
      totalTax += taxAmount;

      return {
        chargeTypeId: line.chargeTypeId,
        description: line.description,
        quantity: qty,
        unitPrice: line.unitPrice,
        amount,
        taxRate,
        taxAmount,
        lineTotal: Math.round((amount + taxAmount) * 100) / 100,
        sortOrder: idx,
      };
    });

    subtotal = Math.round(subtotal * 100) / 100;
    totalTax = Math.round(totalTax * 100) / 100;
    const totalAmount = Math.round((subtotal + totalTax) * 100) / 100;
    if (totalAmount <= 0) {
      throw AppError.validation('Credit note total amount must be greater than zero');
    }

    // Check if credit note requires workflow approval (threshold check)
    const workflowDef = await prisma.workflowDefinition.findFirst({
      where: { companyId, entityType: 'credit_note', status: 'active' },
    });
    const needsApproval = workflowDef != null;
    const creditNoteStatus = needsApproval ? 'draft' : 'issued';

    // Atomically lock original invoice, verify remaining unpaid balance (minus any pending draft credit notes),
    // create the credit note, and (when no approval workflow is active) apply it to original.paidAmount.
    const { original, creditNote } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM invoices
        WHERE id = ${originalId}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;

      const lockedOriginal = await tx.invoice.findFirst({
        where: { id: originalId, companyId },
      });
      if (!lockedOriginal) throw AppError.notFound('Original invoice');
      if (lockedOriginal.status === 'draft' || lockedOriginal.status === 'void') {
        throw AppError.validation(
          'Cannot create a credit note for a draft or void invoice. Issue the invoice first.',
        );
      }

      const unpaidBalance = Math.round(
        (Number(lockedOriginal.totalAmount) - Number(lockedOriginal.paidAmount)) * 100,
      ) / 100;
      const pendingDraftCredits = await tx.invoice.aggregate({
        where: {
          companyId,
          originalInvoiceId: originalId,
          invoiceType: 'credit_note',
          status: 'draft',
        },
        _sum: { totalAmount: true },
      });
      const pendingDraftTotal = Math.round(Number(pendingDraftCredits._sum.totalAmount || 0) * 100) / 100;
      const remainingCreditable = Math.max(0, Math.round((unpaidBalance - pendingDraftTotal) * 100) / 100);

      if (remainingCreditable <= 0) {
        throw AppError.validation('Original invoice has no remaining unpaid balance available for a credit note');
      }
      if (totalAmount > remainingCreditable + 0.01) {
        throw AppError.validation(
          `Credit note amount (${totalAmount.toFixed(2)}) cannot exceed remaining unpaid balance (${remainingCreditable.toFixed(2)})`,
        );
      }

      const invoiceNumber = await this.generateInvoiceNumber(companyId, lockedOriginal.propertyId);

      const createdCreditNote = await tx.invoice.create({
        data: {
          companyId,
          propertyId: lockedOriginal.propertyId,
          unitId: lockedOriginal.unitId,
          tenantId: lockedOriginal.tenantId,
          leaseId: lockedOriginal.leaseId,
          departmentCenterId: lockedOriginal.departmentCenterId,
          costCenterId: lockedOriginal.costCenterId,
          invoiceNumber,
          invoiceType: 'credit_note',
          billType: lockedOriginal.billType || 'other',
          status: creditNoteStatus,
          invoiceDate: new Date(),
          dueDate: new Date(),
          subtotal,
          taxAmount: totalTax,
          totalAmount,
          paidAmount: 0,
          currency: lockedOriginal.currency,
          originalInvoiceId: originalId,
          creditReason: dto.creditReason as string,
          createdBy: userId,
          lines: { create: lineData },
        },
      });

      // Only apply credit immediately if no approval workflow
      if (!needsApproval) {
        const newPaid = Math.round((Number(lockedOriginal.paidAmount) + totalAmount) * 100) / 100;
        const newStatus = newPaid >= Number(lockedOriginal.totalAmount) ? 'paid' : 'partially_paid';
        await tx.invoice.update({
          where: { id: originalId },
          data: { paidAmount: newPaid, status: newStatus },
        });
      }

      return { original: lockedOriginal, creditNote: createdCreditNote };
    });

    // Start workflow if approval is needed
    if (needsApproval && workflowDef) {
      try {
        const instance = await workflowEngine.startInstance(
          workflowDef.id,
          'credit_note',
          creditNote.id,
          {
            creditNoteId: creditNote.id,
            invoiceNumber: creditNote.invoiceNumber,
            originalInvoiceId: originalId,
            amount: totalAmount,
            creditReason: dto.creditReason,
          },
          userId,
        );
        if (instance) {
          await prisma.invoice.update({
            where: { id: creditNote.id },
            data: { workflowInstanceId: instance.id },
          });
        }
      } catch (err: any) {
        logger.error(`Failed to start credit note workflow: ${err.message}`);
      }
    }

    // GL auto-posting for immediately issued credit note:
    // Dr Revenue per ChargeType (fallback 4100) + Dr Tax Payable (2200) / Cr Accounts Receivable (1-2210)
    if (!needsApproval && (await isAccountingIntegrationActive(companyId, original.propertyId))) {
      try {
        const ctIds = Array.from(
          new Set(lineData.map((l) => l.chargeTypeId).filter((cid): cid is string => Boolean(cid))),
        );
        const cts = ctIds.length > 0
          ? await prisma.chargeType.findMany({
              where: { id: { in: ctIds } },
              select: { id: true, name: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
            })
          : [];
        const ctMap = new Map(cts.map((ct) => [ct.id, ct]));

        const glLines: Array<{
          accountCode: string;
          debit: number;
          credit: number;
          description?: string;
          departmentCenterId?: string | null;
          costCenterId?: string | null;
        }> = [];

        for (const l of lineData) {
          if (l.amount <= 0) continue;
          const ct = ctMap.get(l.chargeTypeId);
          glLines.push({
            accountCode: ct?.glAccountCode?.trim() || '4100',
            debit: l.amount,
            credit: 0,
            description: `Credit Note ${creditNote.invoiceNumber} — ${l.description || ct?.name || 'Revenue'}`,
            departmentCenterId: ct?.departmentCenterId || original.departmentCenterId || null,
            costCenterId: ct?.costCenterId || original.costCenterId || null,
          });
        }
        if (totalTax > 0) {
          glLines.push({
            accountCode: '2200',
            debit: totalTax,
            credit: 0,
            description: `Tax reversal — ${creditNote.invoiceNumber}`,
            departmentCenterId: original.departmentCenterId || null,
            costCenterId: original.costCenterId || null,
          });
        }
        glLines.push({
          accountCode: '1-2210',
          debit: 0,
          credit: totalAmount,
          description: `AR credit note ${creditNote.invoiceNumber} (orig ${original.invoiceNumber})`,
          departmentCenterId: original.departmentCenterId || null,
          costCenterId: original.costCenterId || null,
        });

        await glService.postAutoJournal({
          companyId,
          entryDate: creditNote.invoiceDate.toISOString().split('T')[0],
          entryType: 'credit_note',
          description: `Credit Note ${creditNote.invoiceNumber} against ${original.invoiceNumber}`,
          referenceType: 'invoice',
          referenceId: creditNote.id,
          propertyId: original.propertyId,
          departmentCenterId: original.departmentCenterId || null,
          costCenterId: original.costCenterId || null,
          lines: glLines,
        });
      } catch (err: any) {
        logger.error(`GL auto-post for credit note ${creditNote.invoiceNumber} failed: ${err.message}`);
      }
    }

    // Send credit note notification
    const tenantObj = await prisma.tenant.findUnique({ where: { id: original.tenantId }, select: { firstName: true, lastName: true, companyName: true, tenantType: true } });
    const tenantName = tenantObj?.tenantType === 'company'
      ? tenantObj.companyName || ''
      : `${tenantObj?.firstName || ''} ${tenantObj?.lastName || ''}`.trim();
    billingNotifications.creditNoteIssued({
      ...creditNote, companyId, tenantId: original.tenantId, currency: original.currency,
    }, original.invoiceNumber || '', tenantName);

    await this.invalidateCompanyCache(companyId);
    return creditNote;
  }

  // ── Overdue Transition ──────────────────────

  async transitionOverdue(companyId: string) {
    if (!companyId) {
      throw AppError.validation('companyId is required to transition overdue invoices');
    }
    const today = new Date();
    const result = await prisma.$executeRaw`
      UPDATE invoices
      SET status = 'overdue', updated_at = NOW()
      WHERE company_id = ${companyId}::uuid
        AND status IN ('issued', 'sent')
        AND invoice_type = 'invoice'
        AND (due_date + grace_period_days * INTERVAL '1 day') < ${today}
    `;
    if (result > 0) {
      await this.invalidateCompanyCache(companyId);
      logger.info(`Transitioned ${result} invoices to overdue for company ${companyId}`);
    }
    return result;
  }

  // ── Helpers ─────────────────────────────────

  private calculateProratedAmount(monthlyAmount: number, prorateFrom: Date, periodEnd: Date, billingCycle: string): number {
    if (billingCycle !== 'monthly') return monthlyAmount;
    const daysInMonth = new Date(Date.UTC(prorateFrom.getUTCFullYear(), prorateFrom.getUTCMonth() + 1, 0)).getUTCDate();
    const daysInPeriod = Math.ceil((periodEnd.getTime() - prorateFrom.getTime()) / 86400000) + 1;
    return Math.round((monthlyAmount / daysInMonth) * daysInPeriod * 100) / 100;
  }

  private getCycleMonths(billingCycle: string): number {
    return getBillingCycleMonths(billingCycle);
  }

  /**
   * Computes the next billing date by advancing `billingCycle` months from `periodFrom`,
   * clamping to the target month's maximum days (e.g. Feb 28/29, Apr 30), and snapping back
   * to the contract's original `billingDay` (e.g. 31st) when the month has enough days.
   */
  private computeNextBillingDate(periodFrom: Date, billingDay: number, billingCycle: string): Date {
    const d = new Date(periodFrom);
    const startYear = d.getUTCFullYear();
    const startMonth = d.getUTCMonth();
    const monthsToAdd = this.getCycleMonths(billingCycle);

    const totalMonths = startMonth + monthsToAdd;
    const targetYear = startYear + Math.floor(totalMonths / 12);
    const targetMonth = totalMonths % 12;
    const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const day = Math.min(billingDay, maxDay);

    return new Date(Date.UTC(targetYear, targetMonth, day));
  }
}

export const invoicesService = new InvoicesService();
