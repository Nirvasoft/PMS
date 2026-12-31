import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { ensurePropertySetupScope, resolveEffectivePropertyId } from '../../common/propertySetupScope';
import { billingNotifications } from './billingNotifications.service';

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
        status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
        invoiceType: 'invoice',
        dueDate: { lt: today },
      },
    });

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

      penaltyAmount = Math.round(penaltyAmount * 100) / 100;
      if (penaltyAmount <= 0) continue;

      // Skip if penalty hasn't changed (avoid unnecessary updates)
      if (!isFirstTime && penaltyAmount === Number(invoice.penaltyAmount)) continue;

      // Get penalty charge type from pre-fetched list
      const penaltyChargeType =
        penaltyChargeTypes.find((ct) => ct.companyId === invoice.companyId) ||
        penaltyChargeTypes.find((ct) => ct.companyId === null);
      if (!penaltyChargeType) continue;

      const previousPenalty = Number(invoice.penaltyAmount) || 0;
      const penaltyDelta = penaltyAmount - previousPenalty;

      if (isFirstTime) {
        // First time: create penalty line + update invoice
        await prisma.$transaction([
          prisma.invoiceLine.create({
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
          }),
          prisma.invoice.update({
            where: { id: invoice.id },
            data: {
              penaltyAmount,
              penaltyAppliedAt: new Date(),
              totalAmount: { increment: penaltyAmount },
              status: 'overdue',
            },
          }),
        ]);
      } else {
        // Recalculation: update existing penalty line + adjust invoice total
        const existingLine = await prisma.invoiceLine.findFirst({
          where: { invoiceId: invoice.id, chargeTypeId: penaltyChargeType.id },
          orderBy: { sortOrder: 'desc' },
        });

        if (existingLine) {
          await prisma.$transaction([
            prisma.invoiceLine.update({
              where: { id: existingLine.id },
              data: {
                description: `Late payment penalty (${daysOverdue} days overdue)`,
                unitPrice: penaltyAmount,
                amount: penaltyAmount,
                lineTotal: penaltyAmount,
              },
            }),
            prisma.invoice.update({
              where: { id: invoice.id },
              data: {
                penaltyAmount,
                totalAmount: { increment: penaltyDelta },
              },
            }),
          ]);
        }
      }

      applied++;
      logger.info(`${isFirstTime ? 'Applied' : 'Recalculated'} penalty of ${penaltyAmount} to invoice ${invoice.invoiceNumber} (${daysOverdue} days overdue)`);

      // Send notification at milestone days: 1, 7, 14, 30 (or first time)
      const notifyDays = [1, 7, 14, 30];
      if (isFirstTime || notifyDays.includes(daysOverdue)) {
        const tenant = await prisma.tenant.findUnique({ where: { id: invoice.tenantId }, select: { firstName: true, lastName: true, companyName: true, tenantType: true } });
        const tenantName = tenant?.tenantType === 'company'
          ? tenant.companyName || ''
          : `${tenant?.firstName || ''} ${tenant?.lastName || ''}`.trim();
        billingNotifications.invoiceOverduePenalty(
          invoice, penaltyAmount, daysOverdue, tenantName,
        );
      }
    }

    if (applied > 0) {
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
