import { prisma } from '../../../common/database';
import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { sequenceService } from '../../../common/sequence.service';
import {
  addDaysUtc,
  calcEndDateFromStartAndCycleUtc,
  calcLeaseTermMonths,
  resolveTerminationPolicy,
  computeTerminationPenalty,
} from './helpers';
import { escalationService } from './escalation.service';
import { workflowEngine } from '../../workflow/services/engine.service';
import { billingSchedulesService } from '../../billing/billingSchedules.service';
import { invoicesService } from '../../billing/invoices.service';
import { webhookLeaseActivated, webhookLeaseTerminated, webhookLeaseRenewed } from '../../../common/webhookHooks';
import { unitsService } from '../../units/units.service';
import { clearShopIdentityOp } from '../../mall/shopProfileReset';

export class LeasesLifecycleService {
  /**
   * Computes the proper unit status from any remaining active/pending/draft leases on the unit,
   * so cancelling or terminating one lease never downgrades a unit still held by another lease.
   */
  private async resolveUnitStatusFromRemainingLeases(
    tx: Pick<typeof prisma, 'lease'>,
    unitId: string,
  ): Promise<'occupied' | 'reserved' | 'available'> {
    const remaining = await tx.lease.findMany({
      where: {
        unitId,
        deletedAt: null,
        status: { in: ['active', 'approved', 'pending_approval', 'draft'] },
      },
      select: { status: true, handoverDate: true, startDate: true },
    });
    if (remaining.length === 0) return 'available';
    const now = new Date();
    const hasOccupiedActive = remaining.some((l) => {
      if (l.status !== 'active') return false;
      const effectiveHandover = l.handoverDate ? new Date(l.handoverDate) : new Date(l.startDate);
      return effectiveHandover <= now;
    });
    return hasOccupiedActive ? 'occupied' : 'reserved';
  }

  // ── Submit for approval ───────────────────
  async submit(id: string, companyId: string, submittedBy: string) {
    const lease = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!lease) throw AppError.notFound('Lease');
    if (lease.status !== 'draft') throw new AppError(400, 'NOT_DRAFT', 'Only draft leases can be submitted');
    if (!lease.tenantId) throw new AppError(400, 'MISSING_TENANT', 'Tenant is required');
    if (Number(lease.rentAmount) <= 0) throw new AppError(400, 'INVALID_RENT', 'Rent amount must be greater than 0');

    // Check if there is a workflow definition for lease approval
    const def = await prisma.workflowDefinition.findFirst({
      where: { companyId, entityType: 'lease', status: 'active' },
    });

    if (def) {
      // Start workflow instance
      const instance = await workflowEngine.startInstance(
        def.id,
        'lease',
        lease.id,
        {
          leaseId: lease.id,
          leaseNumber: lease.leaseNumber,
          rentAmount: Number(lease.rentAmount),
          tenantId: lease.tenantId,
          propertyId: lease.propertyId,
        },
        submittedBy
      );

      if (!instance) throw new AppError(500, 'WORKFLOW_ERROR', 'Failed to start workflow instance');

      await prisma.lease.update({
        where: { id },
        data: { status: 'pending_approval', workflowInstanceId: instance.id },
      });

      return { leaseId: id, status: 'pending_approval', workflowInstanceId: instance.id };
    } else {
      // No workflow configured → approve directly
      await prisma.lease.update({
        where: { id },
        data: { status: 'approved', approvedBy: submittedBy, approvedAt: new Date() },
      });
      return { leaseId: id, status: 'approved', workflowInstanceId: null };
    }
  }

  // ── Activate ─────────────────────────────
  async activate(id: string, companyId: string, activatedBy: string) {
    const lease = await prisma.lease.findFirst({
      where: { id, companyId, deletedAt: null },
      include: {
        unit: {
          include: {
            property: true,
            unitCharges: {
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
            },
          },
        },
        // Load charge schedules (created at lease-creation time, promoted to active on activation).
        // These are what invoicesService.createFromLease iterates to issue per-charge invoices.
        billingSchedules: {
          where: { status: { in: ['draft', 'active'] } },
          select: {
            id: true,
            chargeTypeId: true,
            amount: true,
            quantity: true,
            description: true,
            billingCycle: true,
            departmentCenterId: true,
            costCenterId: true,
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
        },
      },
    });
    if (!lease) throw AppError.notFound('Lease');
    if (!['approved', 'pending_approval', 'draft'].includes(lease.status)) throw new AppError(400, 'INVALID_STATUS', 'Only approved or draft leases can be activated');


    const handoverDate = lease.handoverDate ? new Date(lease.handoverDate) : new Date(lease.startDate);
    const now = new Date();
    const desiredUnitStatus = handoverDate <= now ? 'occupied' : 'reserved';

    // Serialize concurrent activations (e.g. 2 browser tabs) on the same unit with FOR UPDATE
    const unitStatus = await prisma.$transaction(async (tx) => {
      const lockedUnits = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status" FROM "units" WHERE "id" = ${lease.unitId}::uuid FOR UPDATE
      `;
      const lockedUnit = lockedUnits[0];

      // Block activation if another active lease already overlaps these dates on the same unit
      const conflictingActive = await tx.lease.findFirst({
        where: {
          unitId: lease.unitId,
          id: { not: id },
          deletedAt: null,
          status: 'active',
          startDate: { lt: lease.endDate },
          endDate:   { gt: lease.startDate },
        },
        select: { id: true, leaseNumber: true },
      });
      if (conflictingActive) {
        throw new AppError(
          409,
          'LEASE_OVERLAP',
          `Cannot activate — unit already has an active lease (${conflictingActive.leaseNumber}) overlapping these dates`,
          { conflictingLeaseId: conflictingActive.id, conflictingLeaseNumber: conflictingActive.leaseNumber },
        );
      }

      // Atomic status transition prevents duplicate invoices/schedules when 2 tabs click Activate simultaneously
      const transitioned = await tx.lease.updateMany({
        where: {
          id,
          companyId,
          deletedAt: null,
          status: { in: ['approved', 'pending_approval', 'draft'] },
        },
        data: { status: 'active', activatedAt: now, approvedBy: activatedBy, approvedAt: now },
      });
      if (transitioned.count === 0) {
        throw new AppError(
          409,
          'ALREADY_ACTIVATED',
          'This lease has already been activated or its status has changed. Please refresh the page.',
        );
      }

      // Never downgrade an already-occupied unit to 'reserved' when activating a future non-overlapping lease
      const nextUnitStatus = lockedUnit?.status === 'occupied' ? 'occupied' : desiredUnitStatus;
      await tx.unit.update({ where: { id: lease.unitId }, data: { status: nextUnitStatus } });
      return nextUnitStatus;
    });
    await unitsService.invalidateStatsCache(lease.propertyId);

    await escalationService.generateEscalationSchedule(id);

    // ── Billing branch ────────────────────────────────────────────────────────
    // Query payment_type and partial_amount via raw SQL so they work even if
    // the Prisma client was generated before the migration ran.
    try {
      const extraRows = await prisma.$queryRaw<Array<{ payment_type: string | null; partial_amount: any }>>`
        SELECT "payment_type", "partial_amount" FROM "leases" WHERE "id" = ${id}::uuid
      `;
      if (extraRows && extraRows.length > 0) {
        (lease as any).paymentType = extraRows[0].payment_type || 'fully';
        (lease as any).partialAmount = extraRows[0].partial_amount != null ? Number(extraRows[0].partial_amount) : null;
      }
    } catch (_e) {}

    // Activation billing rules (driven by ChargeCategory.monthly):
    //   1. Non-monthly (monthly = false) charges → auto-create direct invoices grouped by Charge Category
    //      (paymentType 'fully'/'partially' applies to Rent only; Deposit & other non-monthly charges are always 100%).
    //   2. Monthly (monthly = true) charges → active monthly billing schedules starting from startDate (no direct invoice).
    //   3. Non-monthly Rent with paymentType = 'partially' → remaining Rent schedule split across remaining cycles.
    const paymentType = (lease as any).paymentType || 'fully';
    let billingSetupWarning: string | undefined;

    try {
      // 1. Direct invoices for all non-monthly charges, grouped by Charge Category
      const invoices = await invoicesService.createFromLease(lease, activatedBy);
      logger.info(`Direct invoices created for lease ${lease.leaseNumber} (paymentType=${paymentType}): ${invoices.length} invoice(s) — ${invoices.map((i: any) => i.invoiceNumber).join(', ')}`);

      // 2. Create Rent/Deposit/Service schedules when category is monthly=true (or remaining Rent when partially paid)
      await billingSchedulesService.createFromLease(lease);

      // 3. Sync draft leaseCharge schedules: monthly=true → active postpaid; monthly=false → remove draft (direct-invoiced)
      await billingSchedulesService.updateChargeSchedulesFromLease(lease);
      logger.info(`Billing schedules synced for lease ${lease.leaseNumber} (paymentType=${paymentType})`);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      billingSetupWarning = `Lease ${lease.leaseNumber} was activated, but automatic billing setup failed: ${_errObj.message || 'unknown error'}. Please review invoices and billing schedules.`;
      logger.error(billingSetupWarning, { companyId, leaseId: id });
    }

    logger.info(`Lease ${lease.leaseNumber} activated, unit → ${unitStatus}`);
    const result = await prisma.lease.findUniqueOrThrow({ where: { id } });
    webhookLeaseActivated(result);
    return billingSetupWarning ? { ...result, billingSetupWarning } : result;
  }

  // ── Cancel ───────────────────────────────
  async cancel(id: string, companyId: string, reason?: string) {
    const lease = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!lease) throw AppError.notFound('Lease');
    if (!['draft', 'pending_approval'].includes(lease.status)) throw new AppError(400, 'INVALID_STATUS', 'Only draft or pending leases can be cancelled');

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "units" WHERE "id" = ${lease.unitId}::uuid FOR UPDATE`;

      const cancelled = await tx.lease.updateMany({
        where: {
          id,
          companyId,
          deletedAt: null,
          status: { in: ['draft', 'pending_approval'] },
        },
        data: { status: 'cancelled', terminationReason: reason ?? null },
      });
      if (cancelled.count === 0) {
        throw new AppError(
          409,
          'INVALID_STATUS',
          'This lease has already been updated or cancelled. Please refresh the page.',
        );
      }

      await tx.billingSchedule.updateMany({
        where: { leaseId: id, status: { in: ['draft', 'active', 'confirmed', 'paused'] } },
        data: { status: 'cancelled', nextBillingDate: null },
      });

      const nextUnitStatus = await this.resolveUnitStatusFromRemainingLeases(tx, lease.unitId);
      await tx.unit.update({ where: { id: lease.unitId }, data: { status: nextUnitStatus } });
      if (nextUnitStatus === 'available') {
        await clearShopIdentityOp([lease.unitId], tx);
      }
    });
    await unitsService.invalidateStatsCache(lease.propertyId);
    return { leaseId: id, status: 'cancelled' };
  }

  private canAdjustPenalty(actor?: { roles?: string[]; permissions?: string[] }): boolean {
    const isAdmin = (actor?.roles || []).some((r) => ['admin', 'super_admin'].includes(r.toLowerCase().replace(/\s+/g, '_')));
    return isAdmin || (actor?.permissions || []).includes('leases.approve');
  }

  // ── Terminate preview (server-side penalty using the property's policy) ──
  async terminationPreview(id: string, companyId: string, terminationDate: string, actor?: { roles?: string[]; permissions?: string[] }) {
    const lease = await prisma.lease.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { unit: { include: { property: { select: { settings: true } } } } },
    });
    if (!lease) throw AppError.notFound('Lease');
    const policy = resolveTerminationPolicy((lease as any).unit?.property?.settings);
    const calc = computeTerminationPenalty(Number(lease.rentAmount), new Date(terminationDate), new Date(lease.endDate), policy);
    return { ...calc, policy, canAdjust: this.canAdjustPenalty(actor) };
  }

  // ── Terminate ────────────────────────────
  async terminate(
    id: string, companyId: string,
    dto: { terminationDate: string; reason: string; terminateSchedules?: boolean; waivePenalty?: boolean; penaltyOverride?: number; penaltyAdjustReason?: string },
    _terminatedBy: string,
    actor?: { roles?: string[]; permissions?: string[] },
  ) {
    const lease = await prisma.lease.findFirst({
      where: { id, companyId, deletedAt: null },
      include: { unit: { include: { property: { select: { settings: true } } } } },
    });
    if (!lease) throw AppError.notFound('Lease');
    if (lease.status !== 'active') throw new AppError(400, 'NOT_ACTIVE', 'Only active leases can be terminated');

    const termDate = new Date(dto.terminationDate);
    const endDate  = new Date(lease.endDate);
    const policy   = resolveTerminationPolicy((lease as any).unit?.property?.settings);
    const calc     = computeTerminationPenalty(Number(lease.rentAmount), termDate, endDate, policy);
    const isEarly  = calc.isEarly;

    let penalty = calc.penalty;
    let penaltyBreakdown = calc.breakdown;
    let reasonText = dto.reason;
    const wantsAdjust = isEarly && (dto.waivePenalty || dto.penaltyOverride !== undefined);
    if (wantsAdjust) {
      if (!this.canAdjustPenalty(actor)) throw AppError.forbidden('You do not have permission to waive or change the termination penalty');
      if (!dto.penaltyAdjustReason?.trim()) throw new AppError(400, 'REASON_REQUIRED', 'A reason is required to waive or change the penalty');
      const original = calc.penalty;
      if (dto.waivePenalty) { penalty = 0; penaltyBreakdown = `Waived (original ${original})`; }
      else { penalty = Math.round((dto.penaltyOverride as number) * 100) / 100; penaltyBreakdown = `Manual override (original ${original})`; }
      reasonText = `${dto.reason} | Penalty ${dto.waivePenalty ? 'waived' : `changed to ${penalty}`} (calculated ${original}): ${dto.penaltyAdjustReason.trim()}`;
    }

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "units" WHERE "id" = ${lease.unitId}::uuid FOR UPDATE`;

      const terminated = await tx.lease.updateMany({
        where: { id, companyId, deletedAt: null, status: 'active' },
        data: {
          status: 'terminated',
          terminationDate: termDate,
          terminationReason: reasonText,
          terminationType: isEarly ? 'early' : 'normal',
          earlyTerminationPenalty: penalty,
        },
      });
      if (terminated.count === 0) {
        throw new AppError(
          409,
          'NOT_ACTIVE',
          'This lease has already been terminated or is no longer active. Please refresh the page.',
        );
      }

      if (dto.terminateSchedules !== false) {
        await tx.billingSchedule.updateMany({
          where: {
            status: { in: ['active', 'confirmed', 'paused', 'draft'] },
            OR: [
              { leaseId: id },
              { leaseId: null, unitId: lease.unitId, tenantId: lease.tenantId },
            ],
          },
          data: { status: 'cancelled', endDate: termDate, nextBillingDate: null },
        });
      }

      const nextUnitStatus = await this.resolveUnitStatusFromRemainingLeases(tx, lease.unitId);
      await tx.unit.update({ where: { id: lease.unitId }, data: { status: nextUnitStatus } });
      if (nextUnitStatus === 'available') {
        await clearShopIdentityOp([lease.unitId], tx);
      }
    });
    await unitsService.invalidateStatsCache(lease.propertyId);

    const result = { leaseId: id, status: 'terminated', terminationDate: dto.terminationDate, terminationType: isEarly ? 'early' : 'normal', earlyTerminationPenalty: penalty, penaltyBreakdown };
    webhookLeaseTerminated(result, companyId);
    return result;
  }


  // ── Create renewal ───────────────────────
  async createRenewal(
    id: string,
    companyId: string,
    dto: {
      startDate?: string;
      endDate?: string;
      billingCycle?: string;
      rentAmount?: number;
      securityDeposit?: number;
      offerExpiresAt?: string;
    },
    createdBy: string,
  ) {
    const original = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!original) throw AppError.notFound('Lease');
    if (original.status !== 'active') throw new AppError(400, 'NOT_ACTIVE', 'Can only renew active leases');

    const effectiveCycle = dto.billingCycle || original.billingCycle || 'monthly';
    // Default startDate to original lease end date + 1 day, and endDate to startDate + billingCycle
    const start = dto.startDate ? new Date(dto.startDate) : addDaysUtc(original.endDate, 1);
    const end = dto.endDate ? new Date(dto.endDate) : calcEndDateFromStartAndCycleUtc(start, effectiveCycle);
    const leaseNumber = await sequenceService.next(companyId, 'lease', { propertyId: original.propertyId });

    const renewal = await prisma.lease.create({
      data: {
        companyId, propertyId: original.propertyId, unitId: original.unitId,
        tenantId: original.tenantId, parentLeaseId: id,
        leaseNumber, status: 'draft',
        startDate: start, endDate: end, leaseTermMonths: calcLeaseTermMonths(start, end),
        rentAmount: dto.rentAmount ?? original.rentAmount,
        securityDeposit: dto.securityDeposit ?? original.securityDeposit,
        currency: original.currency, billingCycle: effectiveCycle,
        billingDay: original.billingDay, paymentDueDays: original.paymentDueDays,
        escalationType: original.escalationType, escalationValue: original.escalationValue,
        renewalOfferedAt: new Date(),
        renewalOfferExpiresAt: dto.offerExpiresAt ? new Date(dto.offerExpiresAt) : null,
        createdBy,
      },
    });

    await prisma.lease.update({ where: { id }, data: { renewalOfferedAt: new Date() } });
    webhookLeaseRenewed(renewal);
    return renewal;
  }

  async acceptRenewal(id: string, companyId: string) {
    const renewal = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!renewal) throw AppError.notFound('Lease');
    if (renewal.status !== 'draft' || !renewal.parentLeaseId) throw new AppError(400, 'INVALID_STATE', 'This lease is not a renewal offer');

    // Mark original lease as 'renewed'
    await prisma.lease.update({ where: { id: renewal.parentLeaseId }, data: { isRenewed: true, status: 'renewed' } });

    // Mark renewal as accepted (ready for approval/activation)
    const updated = await prisma.lease.update({
      where: { id },
      data: { renewalAcceptedAt: new Date() },
    });

    return updated;
  }

  async declineRenewal(id: string, companyId: string) {
    const renewal = await prisma.lease.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!renewal) throw AppError.notFound('Lease');
    if (renewal.status !== 'draft' || !renewal.parentLeaseId) throw new AppError(400, 'INVALID_STATE', 'This lease is not a renewal offer');

    // Cancel the renewal draft
    const updated = await prisma.lease.update({
      where: { id },
      data: { status: 'cancelled' },
    });

    // Mark the parent lease so the audit trail reflects the offer was declined
    await prisma.lease.update({
      where: { id: renewal.parentLeaseId },
      data: { isRenewed: false },
    });

    return updated;
  }
}

export const leasesLifecycleService = new LeasesLifecycleService();
