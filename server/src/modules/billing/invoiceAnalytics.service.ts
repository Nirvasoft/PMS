import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { cacheGetOrSet, invalidateCacheByPrefix } from '../../common/redis';
import { billingSchedulesService } from './billingSchedules.service';

export class InvoiceAnalyticsService {
  async invalidateCompanyCache(companyId: string) {
    await invalidateCacheByPrefix(`invoices:${companyId}:`);
  }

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
}

export const invoiceAnalyticsService = new InvoiceAnalyticsService();
