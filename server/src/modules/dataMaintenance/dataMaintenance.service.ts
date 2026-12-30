import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { invalidateCacheByPrefix } from '../../common/redis';
import { dataBackupService } from '../backup/backup.service';

export type PurgeScope = 'property' | 'all';

export interface PurgeCountItem {
  key: string;
  label: string;
  count: number;
}

export interface PurgeCountGroup {
  id: string;
  title: string;
  total: number;
  items: PurgeCountItem[];
}

export interface PurgeHistoryItem {
  id: string;
  scope: PurgeScope;
  propertyId: string | null;
  propertyName: string | null;
  backupJobId: string | null;
  backupFilename: string | null;
  totalDeleted: number;
  unitsReset: number;
  sequencesReset: number;
  executedBy: string | null;
  executedByName: string | null;
  executedAt: string;
}

const TX_INTEGRATION_ENTITY_TYPES = [
  'invoice',
  'receipt',
  'credit_note',
  'debit_note',
  'journal_entry',
  'ap_invoice',
  'payment_voucher',
  'expense',
  'lease',
  'refund',
] as const;

const TX_WORKFLOW_ENTITY_TYPES = [
  'lease',
  'invoice',
  'receipt',
  'refund',
  'refund_request',
  'maintenance_ticket',
  'ticket',
  'work_order',
  'move_request',
  'purchase_requisition',
  'expense',
  'ap_invoice',
  'payment_voucher',
  'journal_entry',
  'lead',
] as const;

class DataMaintenanceService {
  private logTableReady: Promise<void> | null = null;
  private indexesReady: Promise<void> | null = null;

  /**
   * Ensures missing FK indexes on child/self-referencing transaction tables exist before bulk DELETEs.
   * Without invoices(original_invoice_id) & child invoice_id/lease_id indexes, PostgreSQL runs
   * O(N^2) sequential scans on FK verification (e.g. 91k x 91k = 8.4B checks taking 6+ minutes).
   */
  private async ensurePurgeIndexes(): Promise<void> {
    if (!this.indexesReady) {
      const statements = [
        'CREATE INDEX IF NOT EXISTS "invoices_original_invoice_id_idx" ON "invoices" ("original_invoice_id")',
        'CREATE INDEX IF NOT EXISTS "receipt_allocations_invoice_id_idx" ON "receipt_allocations" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "refund_requests_receipt_id_idx" ON "refund_requests" ("receipt_id")',
        'CREATE INDEX IF NOT EXISTS "payment_gateway_transactions_invoice_id_idx" ON "payment_gateway_transactions" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "facility_bookings_invoice_id_idx" ON "facility_bookings" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "gto_submissions_invoice_id_idx" ON "gto_submissions" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "cam_billings_invoice_id_idx" ON "cam_billings" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "cam_billings_lease_id_idx" ON "cam_billings" ("lease_id")',
        'CREATE INDEX IF NOT EXISTS "cam_reconciliations_invoice_id_idx" ON "cam_reconciliations" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "booth_rentals_invoice_id_idx" ON "booth_rentals" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "bylaw_violations_invoice_id_idx" ON "bylaw_violations" ("invoice_id")',
        'CREATE INDEX IF NOT EXISTS "leads_converted_lease_id_idx" ON "leads" ("converted_lease_id")',
        'CREATE INDEX IF NOT EXISTS "leases_parent_lease_id_idx" ON "leases" ("parent_lease_id")',
        'CREATE INDEX IF NOT EXISTS "move_requests_lease_id_idx" ON "move_requests" ("lease_id")',
        'CREATE INDEX IF NOT EXISTS "parking_allocations_lease_id_idx" ON "parking_allocations" ("lease_id")',
        'CREATE INDEX IF NOT EXISTS "document_shares_document_id_idx" ON "document_shares" ("document_id")',
      ];
      this.indexesReady = (async () => {
        for (const sql of statements) {
          await prisma.$executeRawUnsafe(sql);
        }
      })().catch((err) => {
        this.indexesReady = null;
        throw err;
      });
    }
    return this.indexesReady;
  }

  private async ensureLogTable(): Promise<void> {
    if (!this.logTableReady) {
      this.logTableReady = (async () => {
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "data_purge_logs" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "scope" VARCHAR(20) NOT NULL,
            "property_id" UUID,
            "property_name" VARCHAR(255),
            "backup_job_id" UUID,
            "backup_filename" VARCHAR(255),
            "total_deleted" INTEGER NOT NULL DEFAULT 0,
            "units_reset" INTEGER NOT NULL DEFAULT 0,
            "sequences_reset" INTEGER NOT NULL DEFAULT 0,
            "summary_json" JSONB,
            "executed_by" UUID,
            "executed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "data_purge_logs_pkey" PRIMARY KEY ("id")
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "data_purge_logs_company_executed_idx"
          ON "data_purge_logs" ("company_id", "executed_at" DESC)
        `);
      })().catch((err) => {
        this.logTableReady = null;
        throw err;
      });
    }
    return this.logTableReady;
  }

  private async resolveScope(companyId: string, scope: PurgeScope, propertyId?: string | null) {
    if (scope !== 'property' && scope !== 'all') {
      throw AppError.validation('Invalid purge scope. Must be "property" or "all".');
    }
    if (scope === 'all') {
      return { scope: 'all' as const, property: null };
    }
    const cleanPropId = (propertyId || '').trim();
    if (!cleanPropId) {
      throw AppError.validation('Please select a property to purge.');
    }
    const property = await prisma.property.findFirst({
      where: { id: cleanPropId, companyId },
      select: { id: true, name: true, code: true },
    });
    if (!property) {
      throw AppError.notFound('Property');
    }
    return { scope: 'property' as const, property };
  }

  private async countMatchingJournalEntries(companyId: string, propertyId: string | null): Promise<{ entries: number; lines: number }> {
    if (!propertyId) {
      const [entries, lines] = await Promise.all([
        prisma.journalEntry.count({ where: { companyId } }),
        prisma.journalEntryLine.count({ where: { journalEntry: { companyId } } }),
      ]);
      return { entries, lines };
    }
    const rows = await prisma.$queryRaw<Array<{ entry_cnt: number; line_cnt: number }>>(Prisma.sql`
      WITH target_je AS (
        SELECT DISTINCT je.id
        FROM "journal_entries" je
        WHERE je.company_id = ${companyId}::uuid
          AND (
            EXISTS (
              SELECT 1 FROM "journal_entry_lines" jel
              WHERE jel.journal_entry_id = je.id AND jel.property_id = ${propertyId}::uuid
            )
            OR (je.reference_id IS NOT NULL AND (
              EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = je.reference_id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propertyId}::uuid)
              OR EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = je.reference_id AND r.company_id = ${companyId}::uuid AND r.property_id = ${propertyId}::uuid)
              OR EXISTS (SELECT 1 FROM "ap_invoices" a WHERE a.id = je.reference_id AND a.company_id = ${companyId}::uuid AND a.property_id = ${propertyId}::uuid)
              OR EXISTS (SELECT 1 FROM "payment_vouchers" pv WHERE pv.id = je.reference_id AND pv.company_id = ${companyId}::uuid AND pv.property_id = ${propertyId}::uuid)
              OR EXISTS (SELECT 1 FROM "expenses" e WHERE e.id = je.reference_id AND e.company_id = ${companyId}::uuid AND e.property_id = ${propertyId}::uuid)
            ))
          )
      )
      SELECT
        (SELECT COUNT(*)::int FROM target_je) AS entry_cnt,
        (SELECT COUNT(*)::int FROM "journal_entry_lines" WHERE journal_entry_id IN (SELECT id FROM target_je)) AS line_cnt
    `);
    return {
      entries: Number(rows[0]?.entry_cnt || 0),
      lines: Number(rows[0]?.line_cnt || 0),
    };
  }

  private async countMatchingIntegrationTxMaps(companyId: string, propertyId: string | null): Promise<number> {
    if (!propertyId) {
      return prisma.integrationEntityMap.count({
        where: { companyId, entityType: { in: [...TX_INTEGRATION_ENTITY_TYPES] } },
      });
    }
    const rows = await prisma.$queryRaw<Array<{ cnt: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS cnt
      FROM "integration_entity_map" m
      WHERE m.company_id = ${companyId}::uuid
        AND (
          (m.entity_type IN ('invoice', 'credit_note', 'debit_note')
            AND EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = m.pms_id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'receipt'
            AND EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = m.pms_id AND r.company_id = ${companyId}::uuid AND r.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'lease'
            AND EXISTS (SELECT 1 FROM "leases" l WHERE l.id = m.pms_id AND l.company_id = ${companyId}::uuid AND l.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'ap_invoice'
            AND EXISTS (SELECT 1 FROM "ap_invoices" a WHERE a.id = m.pms_id AND a.company_id = ${companyId}::uuid AND a.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'payment_voucher'
            AND EXISTS (SELECT 1 FROM "payment_vouchers" pv WHERE pv.id = m.pms_id AND pv.company_id = ${companyId}::uuid AND pv.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'expense'
            AND EXISTS (SELECT 1 FROM "expenses" e WHERE e.id = m.pms_id AND e.company_id = ${companyId}::uuid AND e.property_id = ${propertyId}::uuid))
          OR (m.entity_type = 'journal_entry'
            AND EXISTS (
              SELECT 1 FROM "journal_entry_lines" jel
              WHERE jel.journal_entry_id = m.pms_id AND jel.property_id = ${propertyId}::uuid
            ))
        )
    `);
    return Number(rows[0]?.cnt || 0);
  }

  private async countMatchingWorkflowInstances(companyId: string, propertyId: string | null): Promise<number> {
    if (!propertyId) {
      return prisma.workflowInstance.count({ where: { companyId } });
    }
    const rows = await prisma.$queryRaw<Array<{ cnt: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS cnt
      FROM "workflow_instances" wi
      WHERE wi.company_id = ${companyId}::uuid
        AND (
          EXISTS (SELECT 1 FROM "leases" l WHERE l.workflow_instance_id = wi.id AND l.property_id = ${propertyId}::uuid)
          OR EXISTS (SELECT 1 FROM "invoices" i WHERE i.workflow_instance_id = wi.id AND i.property_id = ${propertyId}::uuid)
          OR EXISTS (SELECT 1 FROM "maintenance_tickets" mt WHERE mt.workflow_instance_id = wi.id AND mt.property_id = ${propertyId}::uuid)
          OR EXISTS (SELECT 1 FROM "move_requests" mr WHERE mr.workflow_instance_id = wi.id AND mr.property_id = ${propertyId}::uuid)
          OR EXISTS (SELECT 1 FROM "refund_requests" rr JOIN "receipts" r ON r.id = rr.receipt_id WHERE rr.workflow_instance_id = wi.id AND r.property_id = ${propertyId}::uuid)
          OR (wi.entity_type = 'lease' AND EXISTS (SELECT 1 FROM "leases" l WHERE l.id::text = wi.entity_id AND l.property_id = ${propertyId}::uuid))
          OR (wi.entity_type = 'invoice' AND EXISTS (SELECT 1 FROM "invoices" i WHERE i.id::text = wi.entity_id AND i.property_id = ${propertyId}::uuid))
          OR (wi.entity_type IN ('ticket', 'maintenance_ticket') AND EXISTS (SELECT 1 FROM "maintenance_tickets" mt WHERE mt.id::text = wi.entity_id AND mt.property_id = ${propertyId}::uuid))
        )
    `);
    return Number(rows[0]?.cnt || 0);
  }

  private async countResettableSequences(companyId: string, propertyId: string | null): Promise<number> {
    const allSeqs = await prisma.companySequence.findMany({
      where: { companyId },
      select: { sequenceKey: true, currentVal: true },
    });
    return allSeqs.filter((s) => {
      if (Number(s.currentVal) <= 0) return false;
      const key = s.sequenceKey.toLowerCase();
      if (key === 'tenant' || key.startsWith('tenant:')) return false;
      if (propertyId) {
        return key.endsWith(`:${propertyId.toLowerCase()}`);
      }
      return true;
    }).length;
  }

  private async getRecentPurges(companyId: string): Promise<PurgeHistoryItem[]> {
    await this.ensureLogTable();
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      scope: string;
      property_id: string | null;
      property_name: string | null;
      backup_job_id: string | null;
      backup_filename: string | null;
      total_deleted: number;
      units_reset: number;
      sequences_reset: number;
      executed_by: string | null;
      executed_at: Date;
    }>>(Prisma.sql`
      SELECT id, scope, property_id, property_name, backup_job_id, backup_filename,
             total_deleted, units_reset, sequences_reset, executed_by, executed_at
      FROM "data_purge_logs"
      WHERE company_id = ${companyId}::uuid
      ORDER BY executed_at DESC
      LIMIT 15
    `);

    const userIds = Array.from(new Set(rows.map((r) => r.executed_by).filter((x): x is string => Boolean(x))));
    const users = userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
        })
      : [];
    const userMap = new Map(
      users.map((u) => [
        u.id,
        [u.profile?.firstName, u.profile?.lastName].filter(Boolean).join(' ').trim() || u.email,
      ]),
    );

    return rows.map((r) => ({
      id: r.id,
      scope: r.scope === 'property' ? 'property' : 'all',
      propertyId: r.property_id,
      propertyName: r.property_name,
      backupJobId: r.backup_job_id,
      backupFilename: r.backup_filename,
      totalDeleted: Number(r.total_deleted || 0),
      unitsReset: Number(r.units_reset || 0),
      sequencesReset: Number(r.sequences_reset || 0),
      executedBy: r.executed_by,
      executedByName: r.executed_by ? (userMap.get(r.executed_by) ?? null) : null,
      executedAt: r.executed_at.toISOString(),
    }));
  }

  /**
   * Returns exact live row counts for every transaction group that will be purged
   * and every master/setup group that will be preserved, without modifying any data.
   */
  async getPreview(companyId: string, scope: PurgeScope, propertyId?: string | null) {
    const resolved = await this.resolveScope(companyId, scope, propertyId);
    const propId = resolved.property?.id ?? null;
    const propFilter = propId ? { companyId, propertyId: propId } : { companyId };
    const unitPropFilter = propId ? { unit: { companyId, propertyId: propId } } : { unit: { companyId } };

    // Wave 1: Billing, AR, Meter Records
    const [
      invoices,
      invoiceLines,
      billingSchedules,
      receipts,
      receiptAllocations,
      refundRequests,
      tenantCredits,
      meterRecordList,
      meterReadingHistory,
      smartMeterReadings,
    ] = await Promise.all([
      prisma.invoice.count({ where: propFilter }),
      prisma.invoiceLine.count({ where: { invoice: propFilter } }),
      prisma.billingSchedule.count({ where: propFilter }),
      prisma.receipt.count({ where: propFilter }),
      prisma.receiptAllocation.count({ where: { invoice: propFilter } }),
      prisma.refundRequest.count({
        where: propId ? { companyId, receipt: { propertyId: propId } } : { companyId },
      }),
      propId
        ? prisma.$queryRaw<Array<{ cnt: number }>>(Prisma.sql`
            SELECT COUNT(*)::int AS cnt FROM "tenant_credits" tc
            WHERE tc.company_id = ${companyId}::uuid
              AND (
                EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = tc.source_id AND r.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = tc.source_id AND i.property_id = ${propId}::uuid)
              )
          `).then((r) => Number(r[0]?.cnt || 0))
        : prisma.tenantCredit.count({ where: { companyId } }),
      prisma.meterRecordList.count({ where: propFilter }),
      prisma.meterReadingHistory.count({ where: unitPropFilter }),
      prisma.smartMeterReading.count({ where: unitPropFilter }),
    ]);

    // Wave 2: Leasing & CRM
    const [
      leases,
      leaseAmendments,
      leaseEscalations,
      commercialLeases,
      leads,
      leadActivities,
      leadViewings,
      shopProfiles,
    ] = await Promise.all([
      prisma.lease.count({ where: propFilter }),
      prisma.leaseAmendment.count({ where: { lease: propFilter } }),
      prisma.leaseEscalationSchedule.count({ where: { lease: propFilter } }),
      prisma.commercialLease.count({ where: { lease: propFilter } }),
      prisma.lead.count({ where: propFilter }),
      prisma.leadActivity.count({ where: { lead: propFilter } }),
      prisma.leadViewing.count({ where: { lead: propFilter } }),
      prisma.shopProfile.count({ where: propFilter }),
    ]);

    // Wave 3: Accounting, AP & Banking
    const [
      journalCounts,
      apInvoices,
      apInvoiceLines,
      paymentVouchers,
      pvAllocations,
      expenses,
      bankStatementImports,
      bankStatementLines,
      paymentGatewayTransactions,
      depreciationEntries,
      assetTransfers,
      budgets,
    ] = await Promise.all([
      this.countMatchingJournalEntries(companyId, propId),
      prisma.apInvoice.count({ where: propFilter }),
      prisma.apInvoiceLine.count({ where: { apInvoice: propFilter } }),
      prisma.paymentVoucher.count({ where: propFilter }),
      prisma.pvAllocation.count({ where: { voucher: propFilter } }),
      prisma.expense.count({ where: propFilter }),
      prisma.bankStatementImport.count({
        where: propId ? { companyId, bankAccount: { propertyId: propId } } : { companyId },
      }),
      prisma.bankStatementLine.count({
        where: propId
          ? { import: { companyId, bankAccount: { propertyId: propId } } }
          : { import: { companyId } },
      }),
      prisma.paymentGatewayTransaction.count({ where: propFilter }),
      prisma.depreciationEntry.count({
        where: propId ? { asset: { companyId, propertyId: propId } } : { asset: { companyId } },
      }),
      prisma.assetTransfer.count({
        where: propId ? { asset: { companyId, propertyId: propId } } : { asset: { companyId } },
      }),
      prisma.budget.count({ where: propFilter }),
    ]);

    // Wave 4: Operations, Maintenance, Inventory, Housekeeping, Security
    const [
      maintenanceTickets,
      workOrders,
      pmWorkOrders,
      camCostEntries,
      stockMovements,
      purchaseRequisitions,
      cleaningTasks,
      housekeepingInspections,
      securityIncidents,
      patrolLogs,
      accessControlEvents,
    ] = await Promise.all([
      prisma.maintenanceTicket.count({ where: propFilter }),
      prisma.workOrder.count({ where: propFilter }),
      prisma.pmWorkOrder.count({
        where: propId ? { companyId, schedule: { propertyId: propId } } : { companyId },
      }),
      prisma.camCostEntry.count({ where: propFilter }),
      prisma.stockMovement.count({
        where: propId ? { companyId, store: { propertyId: propId } } : { companyId },
      }),
      prisma.purchaseRequisition.count({ where: propFilter }),
      prisma.cleaningTask.count({ where: propFilter }),
      prisma.housekeepingInspection.count({ where: propFilter }),
      prisma.securityIncident.count({ where: propFilter }),
      prisma.patrolLog.count({ where: propFilter }),
      prisma.accessControlEvent.count({ where: propFilter }),
    ]);

    // Wave 5: Parking, Mall, Condo & Community
    const [
      parkingAllocations,
      visitorParkingPasses,
      rfidAccessEvents,
      visitors,
      facilityBookings,
      communityComplaints,
      moveRequests,
      announcements,
      polls,
      gtoSubmissions,
      camBillings,
      camReconciliations,
      mallEvents,
      boothRentals,
      footfallCounts,
      fundTransactions,
      generalMeetings,
      bylawViolations,
    ] = await Promise.all([
      prisma.parkingAllocation.count({ where: propFilter }),
      prisma.visitorParkingPass.count({ where: propFilter }),
      prisma.rfidAccessEvent.count({
        where: propId ? { propertyId: propId } : { property: { companyId } },
      }),
      prisma.visitor.count({ where: propFilter }),
      prisma.facilityBooking.count({ where: propFilter }),
      prisma.communityComplaint.count({ where: propFilter }),
      prisma.moveRequest.count({ where: propFilter }),
      prisma.announcement.count({ where: propFilter }),
      prisma.poll.count({ where: propFilter }),
      prisma.gtoSubmission.count({ where: propFilter }),
      prisma.camBilling.count({ where: propFilter }),
      prisma.camReconciliation.count({ where: propFilter }),
      prisma.mallEvent.count({ where: propFilter }),
      prisma.boothRental.count({ where: propFilter }),
      prisma.footfallCount.count({ where: propFilter }),
      prisma.fundTransaction.count({
        where: propId ? { companyId, fundAccount: { propertyId: propId } } : { companyId },
      }),
      prisma.generalMeeting.count({ where: propFilter }),
      prisma.bylawViolation.count({ where: propFilter }),
    ]);

    // Wave 6: Workflows, Documents, Notifications, Audit & Activity Logs
    const [
      workflowInstances,
      unitStatusHistory,
      documentsCount,
      portalSessionsCount,
      integrationEntityMapTx,
      integrationSyncLogs,
      notificationQueue,
      inAppNotifications,
      notificationLogs,
      scheduledNotifications,
      webhookDeliveries,
      cronJobLogs,
      authAuditLogs,
      userActivityTraces,
      biForecasts,
      biAnomalies,
      bmsReadings,
    ] = await Promise.all([
      this.countMatchingWorkflowInstances(companyId, propId),
      prisma.unitStatusHistory.count({ where: unitPropFilter }),
      prisma.document.count({ where: propFilter }),
      propId
        ? prisma.$queryRaw<Array<{ cnt: number }>>(Prisma.sql`
            SELECT COUNT(*)::int AS cnt FROM "portal_sessions" ps
            WHERE ps.company_id = ${companyId}::uuid
              AND EXISTS (SELECT 1 FROM "units" u WHERE u.id = ps.unit_id AND u.property_id = ${propId}::uuid)
          `).then((r) => Number(r[0]?.cnt || 0))
        : prisma.portalSession.count({ where: { companyId } }),
      this.countMatchingIntegrationTxMaps(companyId, propId),
      propId ? Promise.resolve(0) : prisma.integrationSyncLog.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.notificationQueueItem.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.inAppNotification.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.notificationLog.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.scheduledNotification.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.webhookDelivery.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.cronJobLog.count(),
      propId ? Promise.resolve(0) : prisma.authAuditLog.count({ where: { companyId } }),
      propId ? Promise.resolve(0) : prisma.userActivityTrace.count({ where: { companyId } }),
      prisma.biForecast.count({ where: propFilter }),
      prisma.biAnomaly.count({ where: propFilter }),
      prisma.bmsReading.count({
        where: propId ? { companyId, device: { propertyId: propId } } : { companyId },
      }),
    ]);

    // Wave 7: Resets & Preserved Setup Summary
    const [
      unitsToResetCount,
      metersToResetCount,
      sequencesToResetCount,
      preservedProperties,
      preservedUnits,
      preservedTenants,
      preservedUnitCharges,
      preservedUtilityMeters,
      preservedMeterSetups,
      preservedChargeTypes,
      preservedGlAccounts,
      preservedUsers,
      recentPurges,
    ] = await Promise.all([
      prisma.unit.count({ where: { ...propFilter, deletedAt: null, status: { not: 'available' } } }),
      prisma.utilityMeter.count({ where: { ...unitPropFilter, lastReading: { not: null } } }),
      this.countResettableSequences(companyId, propId),
      prisma.property.count({ where: propId ? { id: propId, companyId } : { companyId } }),
      prisma.unit.count({ where: { ...propFilter, deletedAt: null } }),
      prisma.tenant.count({ where: { companyId, deletedAt: null } }),
      prisma.unitCharge.count({ where: unitPropFilter }),
      prisma.utilityMeter.count({ where: unitPropFilter }),
      prisma.meterSetup.count({ where: propFilter }),
      prisma.chargeType.count({ where: propId ? { companyId, propertyId: propId } : { companyId } }),
      prisma.glAccount.count({ where: propId ? { companyId, OR: [{ propertyId: propId }, { propertyId: null }] } : { companyId } }),
      prisma.user.count({ where: { companyId, deletedAt: null } }),
      this.getRecentPurges(companyId),
    ]);

    const makeGroup = (id: string, title: string, items: PurgeCountItem[]): PurgeCountGroup => ({
      id,
      title,
      total: items.reduce((s, i) => s + i.count, 0),
      items,
    });

    const groups: PurgeCountGroup[] = [
      makeGroup('billing', 'Billing, Receivables & Meter Readings', [
        { key: 'invoices', label: 'Invoices', count: invoices },
        { key: 'invoice_lines', label: 'Invoice Lines', count: invoiceLines },
        { key: 'billing_schedules', label: 'Billing Schedules', count: billingSchedules },
        { key: 'receipts', label: 'Receipts', count: receipts },
        { key: 'receipt_allocations', label: 'Receipt Allocations', count: receiptAllocations },
        { key: 'refund_requests', label: 'Refund Requests', count: refundRequests },
        { key: 'tenant_credits', label: 'Tenant Credits', count: tenantCredits },
        { key: 'meter_record_list', label: 'Meter Record History', count: meterRecordList },
        { key: 'meter_reading_history', label: 'Meter Reading Logs', count: meterReadingHistory + smartMeterReadings },
      ]),
      makeGroup('leasing', 'Leases, CRM Leads & Shop Profiles', [
        { key: 'leases', label: 'Leases', count: leases },
        { key: 'lease_children', label: 'Lease Amendments / Escalations / Commercial', count: leaseAmendments + leaseEscalations + commercialLeases },
        { key: 'leads', label: 'CRM Leads', count: leads },
        { key: 'lead_activities', label: 'Lead Activities & Viewings', count: leadActivities + leadViewings },
        { key: 'shop_profiles', label: 'Shop Profiles', count: shopProfiles },
      ]),
      makeGroup('accounting', 'General Ledger, AP & Banking', [
        { key: 'journal_entries', label: 'GL Journal Entries', count: journalCounts.entries },
        { key: 'journal_entry_lines', label: 'GL Journal Lines', count: journalCounts.lines },
        { key: 'ap_invoices', label: 'AP Invoices & Lines', count: apInvoices + apInvoiceLines },
        { key: 'payment_vouchers', label: 'Payment Vouchers & Allocations', count: paymentVouchers + pvAllocations },
        { key: 'expenses', label: 'Expenses', count: expenses },
        { key: 'bank_statements', label: 'Bank Statements & Gateway Txns', count: bankStatementImports + bankStatementLines + paymentGatewayTransactions },
        { key: 'asset_txns', label: 'Depreciation, Asset Transfers & Budgets', count: depreciationEntries + assetTransfers + budgets },
      ]),
      makeGroup('operations', 'Operations, Facility & Inventory', [
        { key: 'maintenance', label: 'Maintenance Tickets, Work Orders & PM', count: maintenanceTickets + workOrders + pmWorkOrders },
        { key: 'cam_costs', label: 'CAM Cost Entries', count: camCostEntries },
        { key: 'inventory', label: 'Stock Movements & Requisitions', count: stockMovements + purchaseRequisitions },
        { key: 'housekeeping', label: 'Cleaning Tasks & Inspections', count: cleaningTasks + housekeepingInspections },
        { key: 'security', label: 'Security Incidents, Patrols & Access Events', count: securityIncidents + patrolLogs + accessControlEvents },
      ]),
      makeGroup('community', 'Parking, Mall, Condo & Community', [
        { key: 'parking', label: 'Parking Allocations, Passes & Gate Events', count: parkingAllocations + visitorParkingPasses + rfidAccessEvents },
        { key: 'visitors_bookings', label: 'Visitors, Bookings, Complaints & Moves', count: visitors + facilityBookings + communityComplaints + moveRequests },
        { key: 'community_posts', label: 'Announcements & Polls', count: announcements + polls },
        { key: 'mall_txns', label: 'GTO, CAM Billings, Events, Booths & Footfall', count: gtoSubmissions + camBillings + camReconciliations + mallEvents + boothRentals + footfallCounts },
        { key: 'condo_txns', label: 'Fund Transactions, AGM & Violations', count: fundTransactions + generalMeetings + bylawViolations },
      ]),
      makeGroup('system_logs', 'Workflows, Documents, Notifications & Audit Logs', [
        { key: 'workflows', label: 'Workflow Instances', count: workflowInstances },
        { key: 'documents', label: 'Documents & Portal Sessions', count: documentsCount + portalSessionsCount },
        { key: 'unit_status_history', label: 'Unit Status History', count: unitStatusHistory },
        { key: 'integration_maps', label: 'ERP Transaction Entity Maps', count: integrationEntityMapTx },
        { key: 'notifications', label: 'Notifications & Queue', count: notificationQueue + inAppNotifications + notificationLogs + scheduledNotifications },
        { key: 'audit_activity', label: 'Auth Audit Logs & Activity Traces', count: authAuditLogs + userActivityTraces },
        { key: 'sync_logs', label: 'Integration / Webhook / Cron / BI / BMS Logs', count: integrationSyncLogs + webhookDeliveries + cronJobLogs + biForecasts + biAnomalies + bmsReadings },
      ]),
    ];

    const totalTransactionRows = groups.reduce((sum, g) => sum + g.total, 0);

    return {
      scope: resolved.scope,
      property: resolved.property,
      totalTransactionRows,
      unitsToResetCount,
      metersToResetCount,
      sequencesToResetCount,
      groups,
      preservedSummary: {
        properties: preservedProperties,
        units: preservedUnits,
        tenants: preservedTenants,
        unitCharges: preservedUnitCharges,
        utilityMeters: preservedUtilityMeters,
        meterSetups: preservedMeterSetups,
        chargeTypes: preservedChargeTypes,
        glAccounts: preservedGlAccounts,
        users: preservedUsers,
      },
      recentPurges,
    };
  }

  /**
   * Executes a full transaction purge while preserving all Setup / Master data and Tenants.
   * Always takes an automatic safety backup first (unless skipBackup is explicitly requested by tests).
   */
  async purgeTransactions(
    companyId: string,
    actorUserId: string,
    dto: {
      scope: PurgeScope;
      propertyId?: string | null;
      confirmText: string;
      skipBackup?: boolean;
    },
  ) {
    if ((dto.confirmText || '').trim() !== 'PURGE') {
      throw AppError.validation('Please type "PURGE" (in uppercase) to confirm transaction purge.');
    }

    const resolved = await this.resolveScope(companyId, dto.scope, dto.propertyId);
    const propId = resolved.property?.id ?? null;
    const scopeLabel = resolved.property ? resolved.property.name : 'All Properties (Company-Wide)';

    // 0. Ensure missing FK indexes exist before bulk DELETEs (prevents O(N^2) FK checks on 90k+ invoices)
    await this.ensurePurgeIndexes();

    // 1. Take mandatory automatic safety backup BEFORE any deletion
    let backupJob: { id: string; filename: string } | null = null;
    if (!dto.skipBackup) {
      const slug = resolved.property
        ? (resolved.property.code || resolved.property.name).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)
        : 'all_properties';
      const created = await dataBackupService.createBackup(companyId, actorUserId, {
        triggerType: 'manual',
        customName: `pre_purge_${slug}`,
        notes: `Auto safety backup before purging transactions (${scopeLabel})`,
      });
      backupJob = { id: created.id, filename: created.filename };
    }

    const propFilter = propId ? { companyId, propertyId: propId } : { companyId };
    const unitPropFilter = propId ? { unit: { companyId, propertyId: propId } } : { unit: { companyId } };

    const deletedCounts: Record<string, number> = {};
    const addCount = (key: string, count: number) => {
      deletedCounts[key] = (deletedCounts[key] || 0) + count;
    };

    let unitsReset = 0;
    let metersReset = 0;
    let sequencesReset = 0;

    // 2. Execute all deletions & resets atomically in FK-safe order
    await prisma.$transaction(
      async (tx) => {
        // 2a. Clean transaction entries in integration_entity_map BEFORE deleting parent invoices/receipts/leases
        if (!propId) {
          const r = await tx.integrationEntityMap.deleteMany({
            where: { companyId, entityType: { in: [...TX_INTEGRATION_ENTITY_TYPES] } },
          });
          addCount('integration_entity_map', r.count);
        } else {
          const r = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "integration_entity_map" m
            WHERE m.company_id = ${companyId}::uuid
              AND (
                (m.entity_type IN ('invoice', 'credit_note', 'debit_note')
                  AND EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = m.pms_id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propId}::uuid))
                OR (m.entity_type = 'receipt'
                  AND EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = m.pms_id AND r.company_id = ${companyId}::uuid AND r.property_id = ${propId}::uuid))
                OR (m.entity_type = 'lease'
                  AND EXISTS (SELECT 1 FROM "leases" l WHERE l.id = m.pms_id AND l.company_id = ${companyId}::uuid AND l.property_id = ${propId}::uuid))
                OR (m.entity_type = 'ap_invoice'
                  AND EXISTS (SELECT 1 FROM "ap_invoices" a WHERE a.id = m.pms_id AND a.company_id = ${companyId}::uuid AND a.property_id = ${propId}::uuid))
                OR (m.entity_type = 'payment_voucher'
                  AND EXISTS (SELECT 1 FROM "payment_vouchers" pv WHERE pv.id = m.pms_id AND pv.company_id = ${companyId}::uuid AND pv.property_id = ${propId}::uuid))
                OR (m.entity_type = 'expense'
                  AND EXISTS (SELECT 1 FROM "expenses" e WHERE e.id = m.pms_id AND e.company_id = ${companyId}::uuid AND e.property_id = ${propId}::uuid))
                OR (m.entity_type = 'journal_entry'
                  AND EXISTS (SELECT 1 FROM "journal_entry_lines" jel WHERE jel.journal_entry_id = m.pms_id AND jel.property_id = ${propId}::uuid))
              )
          `);
          addCount('integration_entity_map', Number(r || 0));
        }

        // 2b. Clean matching GL journal entries BEFORE deleting referenced invoices/receipts/ap/pv/expenses
        if (!propId) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "journal_entries" SET "reversal_of_id" = NULL, "reversed_by_id" = NULL
            WHERE "company_id" = ${companyId}::uuid
              AND ("reversal_of_id" IS NOT NULL OR "reversed_by_id" IS NOT NULL)
          `);
          const jel = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "journal_entry_lines" jel
            USING "journal_entries" je
            WHERE jel.journal_entry_id = je.id AND je.company_id = ${companyId}::uuid
          `);
          const je = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "journal_entries" WHERE company_id = ${companyId}::uuid
          `);
          addCount('journal_entry_lines', Number(jel || 0));
          addCount('journal_entries', Number(je || 0));
        } else {
          await tx.$executeRaw(Prisma.sql`
            WITH target_je AS (
              SELECT DISTINCT je.id
              FROM "journal_entries" je
              WHERE je.company_id = ${companyId}::uuid
                AND (
                  EXISTS (SELECT 1 FROM "journal_entry_lines" jel WHERE jel.journal_entry_id = je.id AND jel.property_id = ${propId}::uuid)
                  OR (je.reference_id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = je.reference_id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = je.reference_id AND r.company_id = ${companyId}::uuid AND r.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "ap_invoices" a WHERE a.id = je.reference_id AND a.company_id = ${companyId}::uuid AND a.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "payment_vouchers" pv WHERE pv.id = je.reference_id AND pv.company_id = ${companyId}::uuid AND pv.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "expenses" e WHERE e.id = je.reference_id AND e.company_id = ${companyId}::uuid AND e.property_id = ${propId}::uuid)
                  ))
                )
            )
            UPDATE "journal_entries"
            SET "reversal_of_id" = NULL, "reversed_by_id" = NULL
            WHERE id IN (SELECT id FROM target_je)
               OR reversal_of_id IN (SELECT id FROM target_je)
               OR reversed_by_id IN (SELECT id FROM target_je)
          `);
          const jeRows = await tx.$queryRaw<Array<{ entry_cnt: number; line_cnt: number }>>(Prisma.sql`
            WITH target_je AS (
              SELECT DISTINCT je.id
              FROM "journal_entries" je
              WHERE je.company_id = ${companyId}::uuid
                AND (
                  EXISTS (SELECT 1 FROM "journal_entry_lines" jel WHERE jel.journal_entry_id = je.id AND jel.property_id = ${propId}::uuid)
                  OR (je.reference_id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = je.reference_id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = je.reference_id AND r.company_id = ${companyId}::uuid AND r.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "ap_invoices" a WHERE a.id = je.reference_id AND a.company_id = ${companyId}::uuid AND a.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "payment_vouchers" pv WHERE pv.id = je.reference_id AND pv.company_id = ${companyId}::uuid AND pv.property_id = ${propId}::uuid)
                    OR EXISTS (SELECT 1 FROM "expenses" e WHERE e.id = je.reference_id AND e.company_id = ${companyId}::uuid AND e.property_id = ${propId}::uuid)
                  ))
                )
            ),
            line_count AS (
              SELECT COUNT(*)::int AS cnt FROM "journal_entry_lines" WHERE journal_entry_id IN (SELECT id FROM target_je)
            ),
            del_entries AS (
              DELETE FROM "journal_entries" WHERE id IN (SELECT id FROM target_je) RETURNING id
            )
            SELECT
              (SELECT COUNT(*)::int FROM del_entries) AS entry_cnt,
              (SELECT cnt FROM line_count) AS line_cnt
          `);
          addCount('journal_entry_lines', Number(jeRows[0]?.line_cnt || 0));
          addCount('journal_entries', Number(jeRows[0]?.entry_cnt || 0));
        }

        // 2c. Clean matching Workflow Instances BEFORE deleting leases/invoices/tickets/moves
        if (!propId) {
          addCount('workflow_history', (await tx.workflowHistory.deleteMany({ where: { instance: { companyId } } })).count);
          addCount('workflow_sla_jobs', (await tx.workflowSlaJob.deleteMany({ where: { instance: { companyId } } })).count);
          addCount('workflow_tasks', (await tx.workflowTask.deleteMany({ where: { instance: { companyId } } })).count);
          addCount('workflow_instances', (await tx.workflowInstance.deleteMany({ where: { companyId } })).count);
        } else {
          const wfDel = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "workflow_instances" wi
            WHERE wi.company_id = ${companyId}::uuid
              AND (
                EXISTS (SELECT 1 FROM "leases" l WHERE l.workflow_instance_id = wi.id AND l.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "invoices" i WHERE i.workflow_instance_id = wi.id AND i.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "maintenance_tickets" mt WHERE mt.workflow_instance_id = wi.id AND mt.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "move_requests" mr WHERE mr.workflow_instance_id = wi.id AND mr.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "refund_requests" rr JOIN "receipts" r ON r.id = rr.receipt_id WHERE rr.workflow_instance_id = wi.id AND r.property_id = ${propId}::uuid)
                OR (wi.entity_type = ANY(${[...TX_WORKFLOW_ENTITY_TYPES]}::text[]) AND (
                  EXISTS (SELECT 1 FROM "leases" l WHERE l.id::text = wi.entity_id AND l.property_id = ${propId}::uuid)
                  OR EXISTS (SELECT 1 FROM "invoices" i WHERE i.id::text = wi.entity_id AND i.property_id = ${propId}::uuid)
                  OR EXISTS (SELECT 1 FROM "maintenance_tickets" mt WHERE mt.id::text = wi.entity_id AND mt.property_id = ${propId}::uuid)
                ))
              )
          `);
          addCount('workflow_instances', Number(wfDel || 0));
        }

        // 2d. Billing & AR (strict FK order: allocations/refunds/credits/receipts -> dependent mall/condo -> invoices -> schedules -> meters)
        const raDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "receipt_allocations" ra
              USING "invoices" i
              WHERE ra.invoice_id = i.id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "receipt_allocations" ra
              USING "invoices" i
              WHERE ra.invoice_id = i.id AND i.company_id = ${companyId}::uuid
            `);
        addCount('receipt_allocations', Number(raDel || 0));
        addCount(
          'refund_requests',
          (await tx.refundRequest.deleteMany({
            where: propId ? { companyId, receipt: { propertyId: propId } } : { companyId },
          })).count,
        );
        if (!propId) {
          addCount('tenant_credits', (await tx.tenantCredit.deleteMany({ where: { companyId } })).count);
        } else {
          const tcDel = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "tenant_credits" tc
            WHERE tc.company_id = ${companyId}::uuid
              AND (
                EXISTS (SELECT 1 FROM "receipts" r WHERE r.id = tc.source_id AND r.property_id = ${propId}::uuid)
                OR EXISTS (SELECT 1 FROM "invoices" i WHERE i.id = tc.source_id AND i.property_id = ${propId}::uuid)
              )
          `);
          addCount('tenant_credits', Number(tcDel || 0));
        }
        addCount('payment_gateway_transactions', (await tx.paymentGatewayTransaction.deleteMany({ where: propFilter })).count);
        addCount('receipts', (await tx.receipt.deleteMany({ where: propFilter })).count);

        // Mall / Condo / Community rows referencing invoices or leases (must precede leases & invoices)
        addCount('gto_submissions', (await tx.gtoSubmission.deleteMany({ where: propFilter })).count);
        addCount('cam_billings', (await tx.camBilling.deleteMany({ where: propFilter })).count);
        addCount('cam_reconciliations', (await tx.camReconciliation.deleteMany({ where: propFilter })).count);
        addCount('booth_rentals', (await tx.boothRental.deleteMany({ where: propFilter })).count);
        addCount('mall_events', (await tx.mallEvent.deleteMany({ where: propFilter })).count);
        addCount('footfall_counts', (await tx.footfallCount.deleteMany({ where: propFilter })).count);
        addCount('bylaw_violations', (await tx.bylawViolation.deleteMany({ where: propFilter })).count);
        addCount('facility_bookings', (await tx.facilityBooking.deleteMany({ where: propFilter })).count);
        addCount('move_requests', (await tx.moveRequest.deleteMany({ where: propFilter })).count);

        // Invoices (clear self-FK first; use fast direct SQL JOIN delete for 100k+ invoice_lines & invoices)
        const ilDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "invoice_lines" il
              USING "invoices" i
              WHERE il.invoice_id = i.id AND i.company_id = ${companyId}::uuid AND i.property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "invoice_lines" il
              USING "invoices" i
              WHERE il.invoice_id = i.id AND i.company_id = ${companyId}::uuid
            `);
        addCount('invoice_lines', Number(ilDel || 0));
        await tx.invoice.updateMany({
          where: { ...propFilter, originalInvoiceId: { not: null } },
          data: { originalInvoiceId: null },
        });
        const invDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "invoices" WHERE company_id = ${companyId}::uuid AND property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "invoices" WHERE company_id = ${companyId}::uuid
            `);
        addCount('invoices', Number(invDel || 0));
        addCount('billing_schedules', (await tx.billingSchedule.deleteMany({ where: propFilter })).count);

        // Meter reading transactions (keep MeterSetup & UtilityMeter!)
        addCount('meter_record_list', (await tx.meterRecordList.deleteMany({ where: propFilter })).count);
        addCount('meter_reading_history', (await tx.meterReadingHistory.deleteMany({ where: unitPropFilter })).count);
        addCount('smart_meter_readings', (await tx.smartMeterReading.deleteMany({ where: unitPropFilter })).count);

        // 2e. Leasing & CRM (keep Tenants!)
        const lvDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "lead_viewings" lv
              USING "leads" l
              WHERE lv.lead_id = l.id AND l.company_id = ${companyId}::uuid AND l.property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "lead_viewings" lv
              USING "leads" l
              WHERE lv.lead_id = l.id AND l.company_id = ${companyId}::uuid
            `);
        addCount('lead_viewings', Number(lvDel || 0));
        const laDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "lead_activities" la
              USING "leads" l
              WHERE la.lead_id = l.id AND l.company_id = ${companyId}::uuid AND l.property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "lead_activities" la
              USING "leads" l
              WHERE la.lead_id = l.id AND l.company_id = ${companyId}::uuid
            `);
        addCount('lead_activities', Number(laDel || 0));
        addCount('leads', (await tx.lead.deleteMany({ where: propFilter })).count);
        addCount('shop_profiles', (await tx.shopProfile.deleteMany({ where: propFilter })).count);
        addCount('commercial_leases', (await tx.commercialLease.deleteMany({ where: { lease: propFilter } })).count);
        addCount('esign_recipients', (await tx.esignRecipient.deleteMany({ where: { lease: propFilter } })).count);
        addCount('lease_amendments', (await tx.leaseAmendment.deleteMany({ where: { lease: propFilter } })).count);
        addCount('lease_escalation_schedule', (await tx.leaseEscalationSchedule.deleteMany({ where: { lease: propFilter } })).count);
        // Unlink residents from leases before deleting leases
        await tx.resident.updateMany({
          where: { ...propFilter, leaseId: { not: null } },
          data: { leaseId: null },
        });
        await tx.lease.updateMany({
          where: { ...propFilter, parentLeaseId: { not: null } },
          data: { parentLeaseId: null },
        });
        addCount('leases', (await tx.lease.deleteMany({ where: propFilter })).count);

        // 2f. AP, Expenses, Banking & Fixed Asset Transactions
        addCount('pv_allocations', (await tx.pvAllocation.deleteMany({ where: { voucher: propFilter } })).count);
        addCount('payment_vouchers', (await tx.paymentVoucher.deleteMany({ where: propFilter })).count);
        addCount('ap_invoice_lines', (await tx.apInvoiceLine.deleteMany({ where: { apInvoice: propFilter } })).count);
        addCount('ap_invoices', (await tx.apInvoice.deleteMany({ where: propFilter })).count);
        addCount('expenses', (await tx.expense.deleteMany({ where: propFilter })).count);
        addCount(
          'bank_statement_lines',
          (await tx.bankStatementLine.deleteMany({
            where: propId
              ? { import: { companyId, bankAccount: { propertyId: propId } } }
              : { import: { companyId } },
          })).count,
        );
        addCount(
          'bank_statement_imports',
          (await tx.bankStatementImport.deleteMany({
            where: propId ? { companyId, bankAccount: { propertyId: propId } } : { companyId },
          })).count,
        );
        // Reset bank account balances to opening balance
        if (propId) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "bank_accounts" SET "currentBalance" = "openingBalance"
            WHERE "companyId" = ${companyId}::uuid AND "propertyId" = ${propId}::uuid
          `);
        } else {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "bank_accounts" SET "currentBalance" = "openingBalance"
            WHERE "companyId" = ${companyId}::uuid
          `);
        }
        addCount(
          'depreciation_entries',
          (await tx.depreciationEntry.deleteMany({
            where: propId ? { asset: { companyId, propertyId: propId } } : { asset: { companyId } },
          })).count,
        );
        addCount(
          'asset_transfers',
          (await tx.assetTransfer.deleteMany({
            where: propId ? { asset: { companyId, propertyId: propId } } : { asset: { companyId } },
          })).count,
        );
        await tx.fixedAsset.updateMany({
          where: propFilter,
          data: { accumulatedDepreciation: 0 },
        });
        addCount('budgets', (await tx.budget.deleteMany({ where: propFilter })).count);

        // 2g. Operations, Maintenance, Facility, Inventory, Housekeeping, Security
        addCount('sla_breach_events', (await tx.slaBreachEvent.deleteMany({ where: { ticket: propFilter } })).count);
        addCount('ticket_photos', (await tx.ticketPhoto.deleteMany({ where: { ticket: propFilter } })).count);
        addCount('work_order_materials', (await tx.workOrderMaterial.deleteMany({ where: { workOrder: propFilter } })).count);
        addCount(
          'pm_work_orders',
          (await tx.pmWorkOrder.deleteMany({
            where: propId ? { companyId, schedule: { propertyId: propId } } : { companyId },
          })).count,
        );
        addCount('work_orders', (await tx.workOrder.deleteMany({ where: propFilter })).count);
        addCount('maintenance_tickets', (await tx.maintenanceTicket.deleteMany({ where: propFilter })).count);
        addCount('cam_cost_entries', (await tx.camCostEntry.deleteMany({ where: propFilter })).count);
        addCount(
          'stock_movements',
          (await tx.stockMovement.deleteMany({
            where: propId ? { companyId, store: { propertyId: propId } } : { companyId },
          })).count,
        );
        addCount('purchase_requisitions', (await tx.purchaseRequisition.deleteMany({ where: propFilter })).count);
        addCount('housekeeping_inspections', (await tx.housekeepingInspection.deleteMany({ where: propFilter })).count);
        addCount('cleaning_tasks', (await tx.cleaningTask.deleteMany({ where: propFilter })).count);
        addCount('patrol_logs', (await tx.patrolLog.deleteMany({ where: propFilter })).count);
        addCount('access_control_events', (await tx.accessControlEvent.deleteMany({ where: propFilter })).count);
        addCount('security_incidents', (await tx.securityIncident.deleteMany({ where: propFilter })).count);

        // 2h. Parking, Visitors, Community & Condo
        addCount(
          'rfid_access_events',
          (await tx.rfidAccessEvent.deleteMany({
            where: propId ? { propertyId: propId } : { property: { companyId } },
          })).count,
        );
        addCount('visitor_parking_passes', (await tx.visitorParkingPass.deleteMany({ where: propFilter })).count);
        addCount('parking_allocations', (await tx.parkingAllocation.deleteMany({ where: propFilter })).count);
        addCount('walkin_approvals', (await tx.walkinApproval.deleteMany({ where: { visitor: propFilter } })).count);
        addCount('visitors', (await tx.visitor.deleteMany({ where: propFilter })).count);
        addCount('community_complaints', (await tx.communityComplaint.deleteMany({ where: propFilter })).count);
        addCount('announcement_reads', (await tx.announcementRead.deleteMany({ where: { announcement: propFilter } })).count);
        addCount('announcements', (await tx.announcement.deleteMany({ where: propFilter })).count);
        addCount('poll_votes', (await tx.pollVote.deleteMany({ where: { poll: propFilter } })).count);
        addCount('polls', (await tx.poll.deleteMany({ where: propFilter })).count);
        addCount(
          'fund_transactions',
          (await tx.fundTransaction.deleteMany({
            where: propId ? { companyId, fundAccount: { propertyId: propId } } : { companyId },
          })).count,
        );
        addCount('meeting_proxies', (await tx.meetingProxy.deleteMany({ where: { meeting: propFilter } })).count);
        addCount('meeting_votes', (await tx.meetingVote.deleteMany({ where: { meeting: propFilter } })).count);
        addCount('meeting_resolutions', (await tx.meetingResolution.deleteMany({ where: { meeting: propFilter } })).count);
        addCount('general_meetings', (await tx.generalMeeting.deleteMany({ where: propFilter })).count);

        // 2i. Documents, Portal Sessions, Unit Occupancy History, BI, BMS & Global Audit/Activity/System Logs
        addCount('document_access_logs', (await tx.documentAccessLog.deleteMany({ where: { document: propFilter } })).count);
        addCount('document_shares', (await tx.documentShare.deleteMany({ where: { document: propFilter } })).count);
        addCount('document_versions', (await tx.documentVersion.deleteMany({ where: { document: propFilter } })).count);
        addCount('documents', (await tx.document.deleteMany({ where: propFilter })).count);
        if (!propId) {
          addCount('portal_sessions', (await tx.portalSession.deleteMany({ where: { companyId } })).count);
        } else {
          const psDel = await tx.$executeRaw(Prisma.sql`
            DELETE FROM "portal_sessions" ps
            WHERE ps.company_id = ${companyId}::uuid
              AND EXISTS (SELECT 1 FROM "units" u WHERE u.id = ps.unit_id AND u.property_id = ${propId}::uuid)
          `);
          addCount('portal_sessions', Number(psDel || 0));
        }

        const ushDel = propId
          ? await tx.$executeRaw(Prisma.sql`
              DELETE FROM "unit_status_history" ush
              USING "units" u
              WHERE ush.unit_id = u.id AND u.company_id = ${companyId}::uuid AND u.property_id = ${propId}::uuid
            `)
          : await tx.$executeRaw(Prisma.sql`
              DELETE FROM "unit_status_history" ush
              USING "units" u
              WHERE ush.unit_id = u.id AND u.company_id = ${companyId}::uuid
            `);
        addCount('unit_status_history', Number(ushDel || 0));
        addCount('bi_forecasts', (await tx.biForecast.deleteMany({ where: propFilter })).count);
        addCount('bi_anomalies', (await tx.biAnomaly.deleteMany({ where: propFilter })).count);
        addCount(
          'bms_readings',
          (await tx.bmsReading.deleteMany({
            where: propId ? { companyId, device: { propertyId: propId } } : { companyId },
          })).count,
        );

        if (!propId) {
          addCount('notification_queue', (await tx.notificationQueueItem.deleteMany({ where: { companyId } })).count);
          addCount('in_app_notifications', (await tx.inAppNotification.deleteMany({ where: { companyId } })).count);
          addCount('notification_logs', (await tx.notificationLog.deleteMany({ where: { companyId } })).count);
          addCount('scheduled_notifications', (await tx.scheduledNotification.deleteMany({ where: { companyId } })).count);
          addCount('integration_sync_logs', (await tx.integrationSyncLog.deleteMany({ where: { companyId } })).count);
          addCount('webhook_deliveries', (await tx.webhookDelivery.deleteMany({ where: { companyId } })).count);
          addCount('cron_job_logs', (await tx.cronJobLog.deleteMany()).count);
          addCount('auth_audit_logs', (await tx.authAuditLog.deleteMany({ where: { companyId } })).count);
          addCount('user_activity_traces', (await tx.userActivityTrace.deleteMany({ where: { companyId } })).count);
        }

        // 2j. Reset Master State cleanly (keep Units, UtilityMeters, ParkingSlots, Tenants, Prefixes!)
        const unitRes = await tx.unit.updateMany({
          where: { ...propFilter, deletedAt: null, status: { not: 'available' } },
          data: { status: 'available' },
        });
        unitsReset = unitRes.count;

        const meterRes = await tx.utilityMeter.updateMany({
          where: { ...unitPropFilter, lastReading: { not: null } },
          data: { lastReading: null },
        });
        metersReset = meterRes.count;

        await tx.parkingSlot.updateMany({
          where: { ...propFilter, status: { in: ['occupied', 'reserved'] } },
          data: { status: 'available' },
        });

        // 2k. Reset transaction running sequences back to 0 (keep prefix/pad & keep tenant sequences!)
        const allSeqs = await tx.companySequence.findMany({
          where: { companyId },
          select: { sequenceKey: true, currentVal: true },
        });
        const keysToReset = allSeqs
          .filter((s) => {
            if (Number(s.currentVal) <= 0) return false;
            const k = s.sequenceKey.toLowerCase();
            if (k === 'tenant' || k.startsWith('tenant:')) return false;
            if (propId) return k.endsWith(`:${propId.toLowerCase()}`);
            return true;
          })
          .map((s) => s.sequenceKey);

        if (keysToReset.length > 0) {
          const seqRes = await tx.companySequence.updateMany({
            where: { companyId, sequenceKey: { in: keysToReset } },
            data: { currentVal: BigInt(0) },
          });
          sequencesReset = seqRes.count;
        }
      },
      { timeout: 600000, maxWait: 30000 },
    );

    const totalDeleted = Object.values(deletedCounts).reduce((sum, n) => sum + n, 0);

    // 3. Invalidate cached counts/dashboards
    await Promise.allSettled([
      invalidateCacheByPrefix(`invoices:${companyId}:`),
      invalidateCacheByPrefix(`units:`),
      invalidateCacheByPrefix(`dashboard:`),
      invalidateCacheByPrefix(`leases:`),
    ]);

    // 4. Record audit log of the purge
    await this.ensureLogTable();
    const logId = crypto.randomUUID();
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "data_purge_logs" (
        "id", "company_id", "scope", "property_id", "property_name",
        "backup_job_id", "backup_filename", "total_deleted", "units_reset",
        "sequences_reset", "summary_json", "executed_by", "executed_at"
      ) VALUES (
        ${logId}::uuid, ${companyId}::uuid, ${resolved.scope},
        ${propId ? Prisma.sql`${propId}::uuid` : Prisma.sql`NULL`},
        ${resolved.property?.name ?? null},
        ${backupJob ? Prisma.sql`${backupJob.id}::uuid` : Prisma.sql`NULL`},
        ${backupJob?.filename ?? null},
        ${totalDeleted}, ${unitsReset}, ${sequencesReset},
        ${JSON.stringify(deletedCounts)}::jsonb,
        ${actorUserId}::uuid, NOW()
      )
    `);

    logger.warn(
      `[DataMaintenance] Transaction purge completed by ${actorUserId} | scope=${scopeLabel} | deleted=${totalDeleted} | unitsReset=${unitsReset} | metersReset=${metersReset} | sequencesReset=${sequencesReset} | backup=${backupJob?.filename ?? 'skipped'}`,
    );

    return {
      id: logId,
      scope: resolved.scope,
      property: resolved.property,
      backupJob,
      totalDeleted,
      unitsReset,
      metersReset,
      sequencesReset,
      deletedCounts,
      executedAt: new Date().toISOString(),
    };
  }
}

export const dataMaintenanceService = new DataMaintenanceService();
