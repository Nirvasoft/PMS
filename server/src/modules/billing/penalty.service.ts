import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { ensurePropertySetupScope, resolveEffectivePropertyId } from '../../common/propertySetupScope';
import { billingNotifications } from './billingNotifications.service';
import { invalidateCacheByPrefix } from '../../common/redis';
import { round2 } from '../../common/money';
import { OUTSTANDING_INVOICE_STATUSES } from '../../common/constants/statuses';

export class PenaltyService {
  async findConfigs(companyId: string, filters?: { propertyId?: string }) {
    await ensurePropertySetupScope();
    const propertyId = filters?.propertyId?.trim() || undefined;

    return prisma.penaltyConfiguration.findMany({
      where: {
        companyId,
        isActive: true,
        ...(propertyId ? { propertyId } : {}),
      },
      include: {
        property: { select: { id: true, name: true } },
        chargeType: { select: { id: true, code: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createConfig(companyId: string, dto: Record<string, unknown>) {
    await ensurePropertySetupScope();
    const propertyId = await resolveEffectivePropertyId(
      companyId,
      (dto.propertyId as string | null | undefined) ?? undefined,
    );

    return prisma.penaltyConfiguration.create({
      data: {
        companyId,
        propertyId,
        chargeTypeId: (dto.chargeTypeId as string) || null,
        gracePeriodDays: dto.gracePeriodDays as number,
        penaltyType: dto.penaltyType as string,
        penaltyValue: dto.penaltyValue as number,
        maxPenaltyPct: (dto.maxPenaltyPct as number) || null,
        compound: (dto.compound as boolean) || false,
        tieredConfig: (dto.tieredConfig as Prisma.InputJsonValue) ?? Prisma.JsonNull,
      },
    });
  }

  /**
   * Daily job: find overdue invoices past grace period for a single company, calculate and apply penalty.
   */
  async checkAndApplyPenalties(companyId: string) {
    if (!companyId) {
      throw AppError.validation('companyId is required to apply late payment penalties');
    }
    const today = new Date();
    let applied = 0;

    // Pre-fetch active penalty configurations once for this company (prevents cross-tenant mixing & N+1 queries)
    const activeConfigs = await prisma.penaltyConfiguration.findMany({
      where: { companyId, isActive: true },
    });
    if (activeConfigs.length === 0) {
      return 0;
    }

    const penaltyChargeTypes = await prisma.chargeType.findMany({
      where: { companyId, code: 'LATE_PAYMENT_PENALTY' },
    });
    if (penaltyChargeTypes.length === 0) {
      return 0;
    }

    // Find overdue invoices past due date strictly for this company
    const overdueInvoices = await prisma.invoice.findMany({
      where: {
        companyId,
        status: { in: [...OUTSTANDING_INVOICE_STATUSES] },
        invoiceType: 'invoice',
        dueDate: { lt: today },
      },
    });

    // Batch-preload tenants once instead of querying per invoice inside the loop (prevents N+1)
    const tenantIds = Array.from(new Set(overdueInvoices.map((inv) => inv.tenantId)));
    const tenants = tenantIds.length > 0
      ? await prisma.tenant.findMany({
          where: { id: { in: tenantIds }, companyId },
          select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true },
        })
      : [];
    const tenantMap = new Map(tenants.map((t) => [t.id, t]));

    for (const invoice of overdueInvoices) {
      const dueDate = new Date(invoice.dueDate);
      const graceDays = invoice.gracePeriodDays || 0;
      const graceEnd = new Date(dueDate);
      graceEnd.setDate(graceEnd.getDate() + graceDays);

      if (today <= graceEnd) continue; // Still within grace period

      const config =
        activeConfigs.find((c) => c.companyId === invoice.companyId && c.propertyId === invoice.propertyId) ||
        activeConfigs.find((c) => c.companyId === invoice.companyId && c.propertyId === null);
      if (!config) continue;

      const daysOverdue = Math.ceil((today.getTime() - graceEnd.getTime()) / 86400000);
      const isFirstTime = !invoice.penaltyAppliedAt;
      const isRecalcType = ['percentage_per_day', 'tiered'].includes(config.penaltyType);

      // Skip already-penalized invoices unless they use a daily-recalc type
      if (!isFirstTime && !isRecalcType) continue;

      let penaltyAmount = 0;
      const base = Number(invoice.subtotal);

      switch (config.penaltyType) {
        case 'fixed_amount':
          penaltyAmount = Number(config.penaltyValue);
          break;
        case 'percentage':
          penaltyAmount = base * (Number(config.penaltyValue) / 100);
          break;
        case 'percentage_per_day':
          penaltyAmount = config.compound
            ? base * (Math.pow(1 + Number(config.penaltyValue) / 100, daysOverdue) - 1)
            : base * (Number(config.penaltyValue) / 100) * daysOverdue;
          break;
        case 'tiered':
          penaltyAmount = this.calculateTieredPenalty(base, daysOverdue, config.tieredConfig);
          break;
      }

      // Apply cap
      if (config.maxPenaltyPct) {
        const maxPenalty = base * (Number(config.maxPenaltyPct) / 100);
        penaltyAmount = Math.min(penaltyAmount, maxPenalty);
      }

      penaltyAmount = round2(penaltyAmount);
      if (penaltyAmount <= 0) continue;

      // Skip if penalty hasn't changed (avoid unnecessary updates)
      if (!isFirstTime && penaltyAmount === Number(invoice.penaltyAmount)) continue;

      // Get penalty charge type from pre-fetched list
      const penaltyChargeType =
        penaltyChargeTypes.find((ct) => ct.companyId === invoice.companyId) ||
        penaltyChargeTypes.find((ct) => ct.companyId === null);
      if (!penaltyChargeType) continue;

      // Lock the invoice row inside a transaction so concurrent receipt allocations cannot
      // race with penalty application and get clobbered back to 'overdue'.
      const openStatuses = new Set<string>(OUTSTANDING_INVOICE_STATUSES);
      const wasUpdated = await prisma.$transaction(async (tx) => {
        const lockedRows = await tx.$queryRaw<Array<{
          id: string;
          status: string;
          total_amount: Prisma.Decimal | number | string;
          paid_amount: Prisma.Decimal | number | string;
          penalty_amount: Prisma.Decimal | number | string | null;
          penalty_applied_at: Date | null;
        }>>`
          SELECT id, status, total_amount, paid_amount, penalty_amount, penalty_applied_at
          FROM invoices
          WHERE id = ${invoice.id}::uuid AND company_id = ${companyId}::uuid
          FOR UPDATE
        `;
        const current = lockedRows[0];
        if (!current || !openStatuses.has(current.status)) return false;
        const outstanding = Number(current.total_amount) - Number(current.paid_amount);
        if (outstanding <= 0.005) return false;

        const lockedFirstTime = !current.penalty_applied_at;
        const previousPenalty = Number(current.penalty_amount) || 0;
        const penaltyDelta = Math.round((penaltyAmount - previousPenalty) * 100) / 100;
        if (!lockedFirstTime && penaltyDelta === 0) return false;

        if (lockedFirstTime) {
          await tx.invoiceLine.create({
            data: {
              invoiceId: invoice.id,
              chargeTypeId: penaltyChargeType.id,
              description: `Late payment penalty (${daysOverdue} days overdue)`,
              quantity: 1,
              unitPrice: penaltyAmount,
              amount: penaltyAmount,
              taxRate: 0,
              taxAmount: 0,
              lineTotal: penaltyAmount,
              sortOrder: 99,
            },
          });
          await tx.invoice.update({
            where: { id: invoice.id },
            data: {
              penaltyAmount,
              penaltyAppliedAt: new Date(),
              totalAmount: { increment: penaltyAmount },
              // Preserve partially_paid status so partial payments are not masked as unpaid overdue
              status: current.status === 'partially_paid' ? 'partially_paid' : 'overdue',
            },
          });
          return true;
        }

        const existingLine = await tx.invoiceLine.findFirst({
          where: { invoiceId: invoice.id, chargeTypeId: penaltyChargeType.id },
          orderBy: { sortOrder: 'desc' },
        });
        if (!existingLine) return false;

        await tx.invoiceLine.update({
          where: { id: existingLine.id },
          data: {
            description: `Late payment penalty (${daysOverdue} days overdue)`,
            unitPrice: penaltyAmount,
            amount: penaltyAmount,
            lineTotal: penaltyAmount,
          },
        });
        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            penaltyAmount,
            totalAmount: { increment: penaltyDelta },
          },
        });
        return true;
      });

      if (!wasUpdated) continue;

      applied++;
      logger.info(`${isFirstTime ? 'Applied' : 'Recalculated'} penalty of ${penaltyAmount} to invoice ${invoice.invoiceNumber} (${daysOverdue} days overdue)`);

      // Send notification at milestone days: 1, 7, 14, 30 (or first time)
      const notifyDays = [1, 7, 14, 30];
      if (isFirstTime || notifyDays.includes(daysOverdue)) {
        const tenant = tenantMap.get(invoice.tenantId);
        const tenantName = tenant?.tenantType === 'company'
          ? tenant.companyName || ''
          : `${tenant?.firstName || ''} ${tenant?.lastName || ''}`.trim();
        billingNotifications.invoiceOverduePenalty(
          invoice, penaltyAmount, daysOverdue, tenantName,
        );
      }
    }

    if (applied > 0) {
      await invalidateCacheByPrefix(`invoices:${companyId}:`);
      logger.info(`Penalty check: applied/recalculated penalties on ${applied} invoices`);
    }
    return applied;
  }

  /**
   * Tiered penalty: different rates for different overdue day ranges.
   * tieredConfig shape: [{ dayFrom: 1, dayTo: 30, rate: 0.01 }, { dayFrom: 31, dayTo: 60, rate: 0.02 }, ...]
   */
  private calculateTieredPenalty(base: number, daysOverdue: number, tieredConfig: any): number {
    if (!tieredConfig || !Array.isArray(tieredConfig)) return 0;
    let total = 0;
    for (const tier of tieredConfig) {
      const from = tier.dayFrom || 0;
      const to = tier.dayTo || Infinity;
      const rate = Number(tier.rate) || 0;
      const daysInTier = Math.min(daysOverdue, to) - from + 1;
      if (daysInTier > 0 && daysOverdue >= from) {
        total += base * (rate / 100) * daysInTier;
      }
    }
    return total;
  }
}

export const penaltyService = new PenaltyService();
