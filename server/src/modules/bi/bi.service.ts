import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';

// Canonical status lists matching schema & domain services (with legacy fallbacks)
const EXCLUDED_INVOICE_STATUSES = ['void', 'draft', 'cancelled'];
const VACANT_UNIT_STATUSES = ['available', 'vacant'];

class BiService {
  // ═══════════════════════════════════════
  //  EXECUTIVE SUMMARY
  // ═══════════════════════════════════════

  async getExecutiveSummary(companyId: string, params: {
    propertyIds?: string[]; dateRange?: string;
  }) {
    const { propertyIds, dateRange = 'ytd' } = params;

    // Calculate date range
    const now = new Date();
    let fromDate: Date;
    switch (dateRange) {
      case 'mtd': fromDate = new Date(now.getFullYear(), now.getMonth(), 1); break;
      case 'qtd': fromDate = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1); break;
      case 'ytd': default: fromDate = new Date(now.getFullYear(), 0, 1); break;
      case '12m': fromDate = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()); break;
    }

    const propertyWhere: any = { companyId };
    if (propertyIds?.length) propertyWhere.id = { in: propertyIds };

    // ── Portfolio-level KPIs ──
    const properties = await prisma.property.findMany({
      where: propertyWhere,
      select: { id: true, name: true, propertyType: true },
    });
    const propIds = properties.map(p => p.id);

    const [totalUnits, occupiedUnits, invoicesAgg, paidAgg, openTickets, criticalTickets] = await Promise.all([
      prisma.unit.count({ where: { companyId, propertyId: { in: propIds }, deletedAt: null } }),
      prisma.unit.count({ where: { companyId, propertyId: { in: propIds }, status: 'occupied', deletedAt: null } }),
      prisma.invoice.aggregate({
        where: { companyId, propertyId: { in: propIds }, invoiceDate: { gte: fromDate }, status: { notIn: EXCLUDED_INVOICE_STATUSES } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: { companyId, propertyId: { in: propIds }, invoiceDate: { gte: fromDate }, status: 'paid' },
        _sum: { totalAmount: true },
      }),
      prisma.maintenanceTicket.count({
        where: { companyId, propertyId: { in: propIds }, status: { in: ['open', 'in_progress', 'assigned'] } },
      }),
      prisma.maintenanceTicket.count({
        where: { companyId, propertyId: { in: propIds }, status: { in: ['open', 'in_progress'] }, priority: 'critical' },
      }),
    ]);

    const totalRevenue = Number(invoicesAgg._sum.totalAmount || 0);
    const totalPaid = Number(paidAgg._sum.totalAmount || 0);
    const occupancyRate = totalUnits > 0 ? (occupiedUnits / totalUnits) * 100 : 0;
    const collectionRate = totalRevenue > 0 ? (totalPaid / totalRevenue) * 100 : 0;

    // Previous period comparison for trends
    const prevFromDate = new Date(fromDate);
    const periodLength = now.getTime() - fromDate.getTime();
    prevFromDate.setTime(fromDate.getTime() - periodLength);

    const prevRevenue = await prisma.invoice.aggregate({
      where: { companyId, propertyId: { in: propIds }, invoiceDate: { gte: prevFromDate, lt: fromDate }, status: { notIn: EXCLUDED_INVOICE_STATUSES } },
      _sum: { totalAmount: true },
    });

    const prevRevenueTotal = Number(prevRevenue._sum.totalAmount || 0);
    const revenueTrendPct = prevRevenueTotal > 0 ? ((totalRevenue - prevRevenueTotal) / prevRevenueTotal * 100) : 0;

    // ── Per-property breakdown (batched groupBy — avoids 5×N connection pool starvation) ──
    const [unitTotalsByProp, occupiedByProp, revByProp, paidByProp, ticketsByProp] = propIds.length > 0
      ? await Promise.all([
          prisma.unit.groupBy({
            by: ['propertyId'],
            where: { companyId, propertyId: { in: propIds }, deletedAt: null },
            _count: { _all: true },
          }),
          prisma.unit.groupBy({
            by: ['propertyId'],
            where: { companyId, propertyId: { in: propIds }, status: 'occupied', deletedAt: null },
            _count: { _all: true },
          }),
          prisma.invoice.groupBy({
            by: ['propertyId'],
            where: { companyId, propertyId: { in: propIds }, invoiceDate: { gte: fromDate }, status: { notIn: EXCLUDED_INVOICE_STATUSES } },
            _sum: { totalAmount: true },
          }),
          prisma.invoice.groupBy({
            by: ['propertyId'],
            where: { companyId, propertyId: { in: propIds }, invoiceDate: { gte: fromDate }, status: 'paid' },
            _sum: { totalAmount: true },
          }),
          prisma.maintenanceTicket.groupBy({
            by: ['propertyId'],
            where: { companyId, propertyId: { in: propIds }, status: { in: ['open', 'in_progress', 'assigned'] } },
            _count: { _all: true },
          }),
        ])
      : [[], [], [], [], []];

    const unitTotalMap = new Map(unitTotalsByProp.map((r) => [r.propertyId, r._count._all]));
    const occupiedMap = new Map(occupiedByProp.map((r) => [r.propertyId, r._count._all]));
    const revMap = new Map(revByProp.map((r) => [r.propertyId, Number(r._sum.totalAmount || 0)]));
    const paidMap = new Map(paidByProp.map((r) => [r.propertyId, Number(r._sum.totalAmount || 0)]));
    const ticketMap = new Map(ticketsByProp.map((r) => [r.propertyId, r._count._all]));

    const propertyStats = properties.map((prop) => {
      const units = unitTotalMap.get(prop.id) || 0;
      const occUnits = occupiedMap.get(prop.id) || 0;
      const propRevenueTotal = revMap.get(prop.id) || 0;
      const propPaidTotal = paidMap.get(prop.id) || 0;
      const propTickets = ticketMap.get(prop.id) || 0;

      return {
        propertyId: prop.id,
        name: prop.name,
        propertyType: prop.propertyType,
        totalUnits: units,
        occupancyRate: units > 0 ? Math.round((occUnits / units) * 1000) / 10 : 0,
        revenueYtd: propRevenueTotal,
        collectionRate: propRevenueTotal > 0 ? Math.round((propPaidTotal / propRevenueTotal) * 1000) / 10 : 0,
        openTickets: propTickets,
      };
    });

    // ── Top alerts ──
    const alerts = await this.generateAlerts(companyId, propIds, fromDate);

    return {
      portfolio: {
        totalProperties: properties.length,
        totalUnits,
        occupancyRate: Math.round(occupancyRate * 10) / 10,
        occupancyTrend: `${occupancyRate >= 0 ? '+' : ''}${occupancyRate.toFixed(1)}%`,
        totalRevenueYtd: totalRevenue,
        revenueTrend: `${revenueTrendPct >= 0 ? '+' : ''}${revenueTrendPct.toFixed(1)}% vs prev period`,
        collectionRate: Math.round(collectionRate * 10) / 10,
        openMaintenanceTickets: openTickets,
        criticalTickets,
      },
      properties: propertyStats,
      topAlerts: alerts,
      dateRange,
      generatedAt: new Date().toISOString(),
    };
  }

  private async generateAlerts(companyId: string, propIds: string[], _fromDate: Date) {
    const alerts: any[] = [];
    const now = new Date();
    const sixtyDaysFromNow = new Date(now.getTime() + 60 * 86400000);

    // Expiring leases
    const expiringLeases = await prisma.lease.count({
      where: { companyId, propertyId: { in: propIds }, status: 'active', endDate: { lte: sixtyDaysFromNow, gte: now } },
    });
    if (expiringLeases > 0) {
      alerts.push({ type: 'lease_expiring', count: expiringLeases, severity: 'warning', message: `${expiringLeases} leases expiring within 60 days` });
    }

    // Overdue invoices
    const overdueInvoices = await prisma.invoice.findMany({
      where: { companyId, propertyId: { in: propIds }, status: 'overdue', dueDate: { lt: now } },
      select: { totalAmount: true },
    });
    if (overdueInvoices.length > 0) {
      const overdueTotal = overdueInvoices.reduce((s, i) => s + Number(i.totalAmount), 0);
      alerts.push({ type: 'overdue_invoices', count: overdueInvoices.length, severity: 'high', message: `$${overdueTotal.toLocaleString()} overdue across ${overdueInvoices.length} invoices` });
    }

    // Vacant / available units
    const vacantUnits = await prisma.unit.count({
      where: { companyId, propertyId: { in: propIds }, status: { in: VACANT_UNIT_STATUSES }, deletedAt: null },
    });
    if (vacantUnits > 5) {
      alerts.push({ type: 'vacant_units', count: vacantUnits, severity: 'medium', message: `${vacantUnits} vacant units across portfolio` });
    }

    // Unresolved critical tickets
    const critTickets = await prisma.maintenanceTicket.count({
      where: { companyId, propertyId: { in: propIds }, priority: 'critical', status: { in: ['open', 'in_progress'] } },
    });
    if (critTickets > 0) {
      alerts.push({ type: 'critical_tickets', count: critTickets, severity: 'critical', message: `${critTickets} critical maintenance tickets unresolved` });
    }

    return alerts.sort((a, b) => {
      const sevOrder: Record<string, number> = { critical: 0, high: 1, warning: 2, medium: 3 };
      return (sevOrder[a.severity] || 9) - (sevOrder[b.severity] || 9);
    });
  }

  // ═══════════════════════════════════════
  //  FORECASTING (Statistical — Node.js)
  // ═══════════════════════════════════════

  async getOccupancyForecast(companyId: string, params: {
    propertyId?: string; period?: string;
  }) {
    const { propertyId, period = '6m' } = params;
    const months = period === '12m' ? 12 : 6;

    // Check cache
    const cached = await prisma.biForecast.findFirst({
      where: { companyId, propertyId: propertyId || null, forecastType: 'occupancy', forecastPeriod: period, expiresAt: { gt: new Date() } },
    });
    if (cached) return cached;

    // Get historical monthly occupancy (last 24 months)
    const history = await this.getMonthlyOccupancy(companyId, propertyId, 24);
    if (history.length < 6) {
      return { error: 'Insufficient historical data (need at least 6 months)', data: [] };
    }

    const currentRate = history[history.length - 1]?.value || 0;
    const forecastData = this.linearForecast(history, months);

    // Cache the forecast (avoid upsert on compound unique key when propertyId is null)
    const effectivePropertyId = propertyId || null;
    const expiresAt = new Date(Date.now() + 7 * 86400000); // 7-day cache
    const existingForecast = await prisma.biForecast.findFirst({
      where: { companyId, propertyId: effectivePropertyId, forecastType: 'occupancy', forecastPeriod: period },
      select: { id: true },
    });
    const forecast = existingForecast
      ? await prisma.biForecast.update({
          where: { id: existingForecast.id },
          data: { forecastData, expiresAt },
        })
      : await prisma.biForecast.create({
          data: {
            companyId,
            propertyId: effectivePropertyId,
            forecastType: 'occupancy',
            forecastPeriod: period,
            forecastData,
            expiresAt,
          },
        });

    return { ...forecast, currentRate };
  }

  async getRevenueForecast(companyId: string, params: {
    propertyId?: string; period?: string;
  }) {
    const { propertyId, period = '6m' } = params;
    const months = period === '12m' ? 12 : 6;
    const effectivePropertyId = propertyId || null;

    const cached = await prisma.biForecast.findFirst({
      where: { companyId, propertyId: effectivePropertyId, forecastType: 'revenue', forecastPeriod: period, expiresAt: { gt: new Date() } },
    });
    if (cached) return cached;

    const history = await this.getMonthlyRevenue(companyId, propertyId, 24);
    if (history.length < 6) {
      return { error: 'Insufficient historical data (need at least 6 months)', data: [] };
    }

    const forecastData = this.linearForecast(history, months);
    const expiresAt = new Date(Date.now() + 7 * 86400000);

    const existingForecast = await prisma.biForecast.findFirst({
      where: { companyId, propertyId: effectivePropertyId, forecastType: 'revenue', forecastPeriod: period },
      select: { id: true },
    });
    const forecast = existingForecast
      ? await prisma.biForecast.update({
          where: { id: existingForecast.id },
          data: { forecastData, expiresAt },
        })
      : await prisma.biForecast.create({
          data: {
            companyId,
            propertyId: effectivePropertyId,
            forecastType: 'revenue',
            forecastPeriod: period,
            forecastData,
            expiresAt,
          },
        });

    return forecast;
  }

  private async getMonthlyOccupancy(companyId: string, propertyId: string | undefined, months: number) {
    const result: { date: string; value: number }[] = [];
    const now = new Date();
    const windowStart = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);

    const unitWhere: any = { companyId, deletedAt: null };
    if (propertyId) unitWhere.propertyId = propertyId;

    // Fetch total/current occupied + leases overlapping the window in 3 queries total (was 48)
    const [totalUnits, liveOccupied, leases] = await Promise.all([
      prisma.unit.count({ where: unitWhere }),
      prisma.unit.count({ where: { ...unitWhere, status: 'occupied' } }),
      prisma.lease.findMany({
        where: {
          companyId,
          ...(propertyId ? { propertyId } : {}),
          deletedAt: null,
          status: { in: ['active', 'expired', 'terminated', 'renewed'] },
          startDate: { lte: now },
          endDate: { gte: windowStart },
        },
        select: { unitId: true, startDate: true, endDate: true },
      }),
    ]);

    for (let i = months - 1; i >= 0; i--) {
      const monthStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const monthEnd = new Date(now.getFullYear(), now.getMonth() - i + 1, 0, 23, 59, 59, 999);
      let occupied = liveOccupied;
      if (i > 0 && leases.length > 0) {
        const occupiedUnitIds = new Set<string>();
        for (const l of leases) {
          if (l.startDate <= monthEnd && l.endDate >= monthStart) {
            occupiedUnitIds.add(l.unitId);
          }
        }
        occupied = Math.min(totalUnits, occupiedUnitIds.size);
      }

      const y = monthStart.getFullYear();
      const m = String(monthStart.getMonth() + 1).padStart(2, '0');
      result.push({
        date: `${y}-${m}-01`,
        value: totalUnits > 0 ? Math.round((occupied / totalUnits) * 1000) / 10 : 0,
      });
    }
    return result;
  }

  private async getMonthlyRevenue(companyId: string, propertyId: string | undefined, months: number) {
    const now = new Date();
    const startWindow = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
    const endWindow = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const propFilter = propertyId ? Prisma.sql`AND "property_id" = ${propertyId}::uuid` : Prisma.empty;
    const rows = await prisma.$queryRaw<Array<{ month_key: string; total: unknown }>>`
      SELECT to_char(date_trunc('month', "invoice_date"), 'YYYY-MM-01') AS month_key,
             COALESCE(SUM("total_amount"), 0) AS total
      FROM "invoices"
      WHERE "company_id" = ${companyId}::uuid
        AND "invoice_date" >= ${startWindow}
        AND "invoice_date" <= ${endWindow}
        AND "status" NOT IN ('void', 'draft', 'cancelled')
        ${propFilter}
      GROUP BY 1
    `;
    const byMonth = new Map(rows.map((r) => [r.month_key, Number(r.total || 0)]));

    const result: { date: string; value: number }[] = [];
    for (let i = months - 1; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`;
      result.push({ date: key, value: byMonth.get(key) || 0 });
    }
    return result;
  }

  /**
   * Simple linear regression forecast with confidence intervals.
   * Uses least-squares fit on the last N data points to project forward.
   */
  private linearForecast(history: { date: string; value: number }[], forwardMonths: number) {
    const n = history.length;
    const xs = history.map((_, i) => i);
    const ys = history.map(h => h.value);

    // Least squares: y = mx + b
    const sumX = xs.reduce((s, x) => s + x, 0);
    const sumY = ys.reduce((s, y) => s + y, 0);
    const sumXY = xs.reduce((s, x, i) => s + x * ys[i], 0);
    const sumX2 = xs.reduce((s, x) => s + x * x, 0);

    const m = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX || 1);
    const b = (sumY - m * sumX) / n;

    // Calculate residual std dev for confidence intervals
    const residuals = ys.map((y, i) => y - (m * i + b));
    const residStd = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / (n - 2 || 1));

    const lastDate = new Date(history[n - 1].date);
    const result: any[] = [];

    for (let i = 1; i <= forwardMonths; i++) {
      const futureDate = new Date(lastDate.getFullYear(), lastDate.getMonth() + i, 1);
      const xVal = n - 1 + i;
      const predicted = m * xVal + b;
      const uncertainty = residStd * Math.sqrt(1 + 1 / n + Math.pow(xVal - sumX / n, 2) / (sumX2 - sumX * sumX / n || 1));

      result.push({
        date: futureDate.toISOString().split('T')[0],
        value: Math.round(predicted * 100) / 100,
        lowerBound: Math.round((predicted - 1.96 * uncertainty) * 100) / 100,
        upperBound: Math.round((predicted + 1.96 * uncertainty) * 100) / 100,
      });
    }
    return result;
  }

  // ═══════════════════════════════════════
  //  ANOMALY DETECTION (Z-score / IQR)
  // ═══════════════════════════════════════

  async detectAnomalies(companyId: string) {
    const anomalies: any[] = [];

    // 1. Billing spikes — invoices > 3 std devs from tenant average
    await this.detectBillingAnomalies(companyId, anomalies);

    // 2. Occupancy drops
    await this.detectOccupancyAnomalies(companyId, anomalies);

    // 3. Late payment patterns
    await this.detectLatePaymentAnomalies(companyId, anomalies);

    // Save anomalies to DB
    for (const a of anomalies) {
      // Check if similar anomaly already exists (same type + entity in last 7 days)
      const existing = await prisma.biAnomaly.findFirst({
        where: {
          companyId, anomalyType: a.anomalyType, entityType: a.entityType, entityId: a.entityId,
          detectedAt: { gte: new Date(Date.now() - 7 * 86400000) },
        },
      });
      if (!existing) {
        await prisma.biAnomaly.create({ data: { companyId, ...a } });
      }
    }

    logger.info(`BI anomaly detection: ${anomalies.length} new anomalies found for company ${companyId}`);
    return { detected: anomalies.length, anomalies };
  }

  private async detectBillingAnomalies(companyId: string, anomalies: any[]) {
    const now = new Date();
    const twelveMonthsAgo = new Date(now.getFullYear() - 1, now.getMonth(), 1);

    // Single batched query for all tenant invoices in the last 12 months (replaces N per-tenant queries)
    const [tenants, allInvoices] = await Promise.all([
      prisma.tenant.findMany({
        where: { companyId, deletedAt: null },
        select: { id: true, firstName: true, lastName: true },
      }),
      prisma.invoice.findMany({
        where: { companyId, invoiceDate: { gte: twelveMonthsAgo }, status: { notIn: EXCLUDED_INVOICE_STATUSES } },
        select: { tenantId: true, totalAmount: true, invoiceDate: true, propertyId: true },
        orderBy: { invoiceDate: 'asc' },
      }),
    ]);

    const invoicesByTenant = new Map<string, Array<{ totalAmount: any; invoiceDate: Date; propertyId: string | null }>>();
    for (const inv of allInvoices) {
      if (!inv.tenantId) continue;
      const list = invoicesByTenant.get(inv.tenantId);
      if (list) list.push(inv);
      else invoicesByTenant.set(inv.tenantId, [inv]);
    }

    for (const tenant of tenants) {
      const invoices = invoicesByTenant.get(tenant.id);
      if (!invoices || invoices.length < 3) continue;

      const amounts = invoices.map(i => Number(i.totalAmount));
      const mean = amounts.reduce((s, a) => s + a, 0) / amounts.length;
      const std = Math.sqrt(amounts.reduce((s, a) => s + Math.pow(a - mean, 2), 0) / amounts.length);

      if (std === 0) continue;

      // Check latest 3 months
      const recent = invoices.slice(-3);
      for (const inv of recent) {
        const amt = Number(inv.totalAmount);
        const zScore = Math.abs(amt - mean) / std;
        if (zScore > 3) {
          anomalies.push({
            anomalyType: 'billing_spike',
            propertyId: inv.propertyId,
            entityType: 'tenant',
            entityId: tenant.id,
            description: `${tenant.lastName || tenant.firstName || ''}: Invoice of $${amt.toLocaleString()} is ${zScore.toFixed(1)}σ from average ($${mean.toFixed(0)})`,
            severity: zScore > 5 ? 'high' : 'medium',
            metricValue: amt,
            expectedValue: mean,
            deviationPct: ((amt - mean) / mean * 100),
          });
        }
      }
    }
  }

  private async detectOccupancyAnomalies(companyId: string, anomalies: any[]) {
    const [properties, totalByProp, vacantByProp] = await Promise.all([
      prisma.property.findMany({
        where: { companyId },
        select: { id: true, name: true },
      }),
      prisma.unit.groupBy({
        by: ['propertyId'],
        where: { companyId, deletedAt: null },
        _count: { _all: true },
      }),
      prisma.unit.groupBy({
        by: ['propertyId'],
        where: { companyId, status: { in: VACANT_UNIT_STATUSES }, deletedAt: null },
        _count: { _all: true },
      }),
    ]);

    const totalMap = new Map(totalByProp.map((r) => [r.propertyId, r._count._all]));
    const vacantMap = new Map(vacantByProp.map((r) => [r.propertyId, r._count._all]));

    for (const prop of properties) {
      const totalUnits = totalMap.get(prop.id) || 0;
      const vacant = vacantMap.get(prop.id) || 0;

      if (totalUnits === 0) continue;
      const vacancyRate = (vacant / totalUnits) * 100;

      if (vacancyRate > 20) {
        anomalies.push({
          anomalyType: 'occupancy_drop',
          propertyId: prop.id,
          entityType: 'property',
          entityId: prop.id,
          description: `${prop.name}: ${vacancyRate.toFixed(1)}% vacancy (${vacant}/${totalUnits} units)`,
          severity: vacancyRate > 40 ? 'high' : 'medium',
          metricValue: vacancyRate,
          expectedValue: 10, // benchmark
          deviationPct: vacancyRate - 10,
        });
      }
    }
  }

  private async detectLatePaymentAnomalies(companyId: string, anomalies: any[]) {
    // Find tenants with >50% late payments in last 6 months (2 groupBy queries instead of 2×N)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const [tenants, totalByTenant, lateByTenant] = await Promise.all([
      prisma.tenant.findMany({
        where: { companyId, deletedAt: null },
        select: { id: true, firstName: true, lastName: true },
      }),
      prisma.invoice.groupBy({
        by: ['tenantId'],
        where: { companyId, invoiceDate: { gte: sixMonthsAgo }, status: { notIn: EXCLUDED_INVOICE_STATUSES } },
        _count: { _all: true },
      }),
      prisma.invoice.groupBy({
        by: ['tenantId'],
        where: { companyId, invoiceDate: { gte: sixMonthsAgo }, status: { in: ['overdue', 'partially_paid'] } },
        _count: { _all: true },
      }),
    ]);

    const totalMap = new Map(totalByTenant.map((r) => [r.tenantId, r._count._all]));
    const lateMap = new Map(lateByTenant.map((r) => [r.tenantId, r._count._all]));

    for (const tenant of tenants) {
      const total = totalMap.get(tenant.id) || 0;
      const late = lateMap.get(tenant.id) || 0;

      if (total < 3) continue;
      const lateRate = (late / total) * 100;

      if (lateRate > 50) {
        anomalies.push({
          anomalyType: 'late_payment_risk',
          entityType: 'tenant',
          entityId: tenant.id,
          description: `${tenant.lastName || tenant.firstName || ''}: ${lateRate.toFixed(0)}% late payment rate (${late}/${total} invoices in 6 months)`,
          severity: lateRate > 75 ? 'high' : 'medium',
          metricValue: lateRate,
          expectedValue: 10,
          deviationPct: lateRate - 10,
        });
      }
    }
  }

  async listAnomalies(companyId: string, params: {
    propertyId?: string; acknowledged?: string; page?: number; limit?: number;
  }) {
    const { propertyId, acknowledged, page = 1, limit = 50 } = params;
    const where: any = { companyId };
    if (propertyId) where.propertyId = propertyId;
    if (acknowledged === 'true') where.acknowledgedAt = { not: null };
    if (acknowledged === 'false') where.acknowledgedAt = null;

    const [data, total] = await Promise.all([
      prisma.biAnomaly.findMany({
        where,
        skip: (page - 1) * limit, take: limit,
        orderBy: { detectedAt: 'desc' },
        include: { property: { select: { name: true } } },
      }),
      prisma.biAnomaly.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  async acknowledgeAnomaly(id: string, companyId: string, userId: string) {
    const anomaly = await prisma.biAnomaly.findFirst({ where: { id, companyId } });
    if (!anomaly) throw AppError.notFound('Anomaly');

    return prisma.biAnomaly.update({
      where: { id },
      data: { acknowledgedAt: new Date(), acknowledgedBy: userId },
    });
  }

  async markFalsePositive(id: string, companyId: string, userId: string) {
    const anomaly = await prisma.biAnomaly.findFirst({ where: { id, companyId } });
    if (!anomaly) throw AppError.notFound('Anomaly');

    return prisma.biAnomaly.update({
      where: { id },
      data: { isFalsePositive: true, acknowledgedAt: new Date(), acknowledgedBy: userId },
    });
  }

  // ═══════════════════════════════════════
  //  SAVED REPORTS
  // ═══════════════════════════════════════

  async listReports(companyId: string, params: { reportType?: string; page?: number; limit?: number }) {
    const { reportType, page = 1, limit = 20 } = params;
    const where: any = { companyId };
    if (reportType) where.reportType = reportType;

    const [data, total] = await Promise.all([
      prisma.biReport.findMany({
        where,
        skip: (page - 1) * limit, take: limit,
        orderBy: { createdAt: 'desc' },
        include: { creator: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.biReport.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  async createReport(companyId: string, userId: string, data: any) {
    return prisma.biReport.create({
      data: {
        companyId, createdBy: userId,
        name: data.name,
        description: data.description,
        reportType: data.reportType,
        config: data.config || {},
        isShared: data.isShared || false,
      },
    });
  }

  async runReport(id: string, companyId: string) {
    const report = await prisma.biReport.findFirst({ where: { id, companyId } });
    if (!report) throw AppError.notFound('Report');

    const config = report.config as any;
    let result: any = null;

    // Execute report based on type
    switch (report.reportType) {
      case 'occupancy':
        result = await this.runOccupancyReport(companyId, config);
        break;
      case 'revenue':
        result = await this.runRevenueReport(companyId, config);
        break;
      case 'maintenance':
        result = await this.runMaintenanceReport(companyId, config);
        break;
      case 'portfolio':
        result = await this.getExecutiveSummary(companyId, { dateRange: config.dateRange || 'ytd' });
        break;
      default:
        result = { message: 'Custom report type — configure manually' };
    }

    // Update last run timestamp
    await prisma.biReport.update({ where: { id }, data: { lastRunAt: new Date() } });

    return { report, result, runAt: new Date().toISOString() };
  }

  private async runOccupancyReport(companyId: string, config: any) {
    const properties = await prisma.property.findMany({
      where: { companyId, ...(config.propertyId ? { id: config.propertyId } : {}) },
      select: { id: true, name: true },
    });
    const propIds = properties.map((p) => p.id);

    // Single grouped query instead of 4×N queries
    const grouped = propIds.length > 0
      ? await prisma.unit.groupBy({
          by: ['propertyId', 'status'],
          where: { companyId, propertyId: { in: propIds }, deletedAt: null },
          _count: { _all: true },
        })
      : [];

    const statsByProp = new Map<string, { total: number; occupied: number; vacant: number; underReno: number }>();
    for (const row of grouped) {
      let s = statsByProp.get(row.propertyId);
      if (!s) {
        s = { total: 0, occupied: 0, vacant: 0, underReno: 0 };
        statsByProp.set(row.propertyId, s);
      }
      const c = row._count._all;
      s.total += c;
      if (row.status === 'occupied') s.occupied += c;
      else if (VACANT_UNIT_STATUSES.includes(row.status)) s.vacant += c;
      else if (row.status === 'under_renovation') s.underReno += c;
    }

    const result = properties.map((prop) => {
      const s = statsByProp.get(prop.id) || { total: 0, occupied: 0, vacant: 0, underReno: 0 };
      return {
        propertyId: prop.id,
        propertyName: prop.name,
        totalUnits: s.total,
        occupied: s.occupied,
        vacant: s.vacant,
        underRenovation: s.underReno,
        occupancyRate: s.total > 0 ? Math.round((s.occupied / s.total) * 1000) / 10 : 0,
      };
    });

    return { type: 'occupancy', data: result };
  }

  private async runRevenueReport(companyId: string, config: any) {
    const fromDate = config.fromDate ? new Date(config.fromDate) : new Date(new Date().getFullYear(), 0, 1);
    const toDate = config.toDate ? new Date(config.toDate) : new Date();
    const rangeStart = new Date(fromDate.getFullYear(), fromDate.getMonth(), 1);
    const rangeEnd = new Date(toDate.getFullYear(), toDate.getMonth() + 1, 0, 23, 59, 59, 999);

    const propFilter = config.propertyId ? Prisma.sql`AND "property_id" = ${config.propertyId}::uuid` : Prisma.empty;
    const rows = await prisma.$queryRaw<
      Array<{ month_key: string; invoiced: unknown; collected: unknown; invoice_count: bigint | number }>
    >`
      SELECT to_char(date_trunc('month', "invoice_date"), 'YYYY-MM-01') AS month_key,
             COALESCE(SUM("total_amount"), 0) AS invoiced,
             COALESCE(SUM(CASE WHEN "status" = 'paid' THEN "total_amount" ELSE 0 END), 0) AS collected,
             COUNT(*)::int AS invoice_count
      FROM "invoices"
      WHERE "company_id" = ${companyId}::uuid
        AND "invoice_date" >= ${rangeStart}
        AND "invoice_date" <= ${rangeEnd}
        AND "status" NOT IN ('void', 'draft', 'cancelled')
        ${propFilter}
      GROUP BY 1
    `;
    const byMonth = new Map(
      rows.map((r) => [
        r.month_key,
        {
          invoiced: Number(r.invoiced || 0),
          collected: Number(r.collected || 0),
          invoiceCount: Number(r.invoice_count || 0),
        },
      ]),
    );

    const months: any[] = [];
    const cursor = new Date(rangeStart);
    while (cursor <= toDate) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-01`;
      const row = byMonth.get(key);
      months.push({
        month: key,
        invoiced: row?.invoiced || 0,
        collected: row?.collected || 0,
        invoiceCount: row?.invoiceCount || 0,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    return { type: 'revenue', data: months };
  }

  private async runMaintenanceReport(companyId: string, config: any) {
    const where: any = { companyId };
    if (config.propertyId) where.propertyId = config.propertyId;

    const [byStatus, byPriority, avgResolution] = await Promise.all([
      prisma.maintenanceTicket.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      prisma.maintenanceTicket.groupBy({
        by: ['priority'],
        where,
        _count: true,
      }),
      prisma.maintenanceTicket.findMany({
        where: { ...where, resolvedAt: { not: null } },
        select: { createdAt: true, resolvedAt: true },
        take: 100,
        orderBy: { resolvedAt: 'desc' },
      }),
    ]);

    // Calculate avg resolution time
    const resolutionTimes = avgResolution
      .filter(t => t.resolvedAt)
      .map(t => (t.resolvedAt!.getTime() - t.createdAt.getTime()) / 3600000); // hours

    const avgHours = resolutionTimes.length > 0
      ? resolutionTimes.reduce((s, h) => s + h, 0) / resolutionTimes.length
      : 0;

    return {
      type: 'maintenance',
      data: {
        byStatus: byStatus.map(s => ({ status: s.status, count: s._count })),
        byPriority: byPriority.map(p => ({ priority: p.priority, count: p._count })),
        avgResolutionHours: Math.round(avgHours * 10) / 10,
        totalResolved: resolutionTimes.length,
      },
    };
  }

  async deleteReport(id: string, companyId: string) {
    const report = await prisma.biReport.findFirst({ where: { id, companyId } });
    if (!report) throw AppError.notFound('Report');
    await prisma.biReport.delete({ where: { id } });
    return { deleted: true };
  }
}

export const biService = new BiService();
