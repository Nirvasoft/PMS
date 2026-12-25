import crypto from 'crypto';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { webPushService } from '../notifications/services/web-push.service';

export type PaymentProofMethod = 'kbzpay' | 'wavepay' | 'ayapay' | 'cbpay' | 'bank_transfer' | 'other';

function classifyUtilityBucket(meterType?: string | null, category?: string | null): 'electricity' | 'water' | 'other' {
  const s = `${meterType || ''} ${category || ''}`.toLowerCase();
  if (s.includes('water')) return 'water';
  if (
    s.includes('elec') ||
    s.includes('mepe') ||
    s.includes('light') ||
    s.includes('aircon') ||
    s.includes('power') ||
    s.includes('ct_meter') ||
    s.includes('sub_meter')
  ) {
    return 'electricity';
  }
  return 'other';
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = Math.max(0, Math.min(11, parseInt(m || '1', 10) - 1));
  return `${months[idx]} ${(y || '').slice(-2)}`;
}

class PortalExtrasService {
  private proofTableReady: Promise<void> | null = null;

  private async ensurePaymentProofTable(): Promise<void> {
    if (!this.proofTableReady) {
      this.proofTableReady = (async () => {
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "portal_payment_proofs" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "invoice_id" UUID NOT NULL,
            "tenant_id" UUID NOT NULL,
            "user_id" UUID NOT NULL,
            "payment_method" VARCHAR(40) NOT NULL,
            "amount" NUMERIC(15, 2) NOT NULL,
            "reference_no" VARCHAR(100),
            "notes" TEXT,
            "slip_url" TEXT NOT NULL,
            "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
            "reviewed_by" UUID,
            "reviewed_at" TIMESTAMPTZ(6),
            "review_note" TEXT,
            "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "portal_payment_proofs_pkey" PRIMARY KEY ("id")
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "portal_payment_proofs_company_status_idx"
          ON "portal_payment_proofs" ("company_id", "status", "created_at" DESC)
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "portal_payment_proofs_tenant_idx"
          ON "portal_payment_proofs" ("tenant_id", "created_at" DESC)
        `);
      })().catch((err) => {
        this.proofTableReady = null;
        throw err;
      });
    }
    return this.proofTableReady;
  }

  private async getActiveResident(companyId: string, userId: string) {
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
      include: {
        unit: { select: { id: true, unitNumber: true, propertyId: true } },
        lease: { select: { currency: true } },
      },
    });
    if (!resident) {
      throw AppError.notFound('No active residence found for this user');
    }
    return resident;
  }

  // ═══════════════════════════════════════════════════════════════
  // #1 MONTHLY UTILITY METER USAGE CHART
  // ═══════════════════════════════════════════════════════════════
  async getUtilityUsage(companyId: string, userId: string) {
    const resident = await this.getActiveResident(companyId, userId);
    const unitId = resident.unitId;
    const currency = resident.lease?.currency || 'MMK';

    // 1. Primary source: meter_record_list (exact billing cycles with start/end units & rate)
    const meterRecords = await prisma.meterRecordList.findMany({
      where: { companyId, unitId },
      orderBy: { billDate: 'desc' },
      take: 120,
    });

    // 2. Secondary source: utility_meters + meter_reading_history
    const utilityMeters = await prisma.utilityMeter.findMany({
      where: { companyId, unitId, isActive: true },
      orderBy: { meterType: 'asc' },
    });

    const readingHistory = await prisma.meterReadingHistory.findMany({
      where: { unitId },
      orderBy: { recordedAt: 'asc' },
      take: 120,
    });

    type BucketMonth = {
      month: string;
      label: string;
      electricityUnits: number;
      electricityCost: number;
      waterUnits: number;
      waterCost: number;
      otherUnits: number;
      otherCost: number;
      totalCost: number;
    };

    const monthMap = new Map<string, BucketMonth>();
    const ensureMonth = (ym: string): BucketMonth => {
      let entry = monthMap.get(ym);
      if (!entry) {
        entry = {
          month: ym,
          label: formatMonthLabel(ym),
          electricityUnits: 0,
          electricityCost: 0,
          waterUnits: 0,
          waterCost: 0,
          otherUnits: 0,
          otherCost: 0,
          totalCost: 0,
        };
        monthMap.set(ym, entry);
      }
      return entry;
    };

    const recentReadings: Array<{
      id: string;
      meterNo: string;
      bucket: 'electricity' | 'water' | 'other';
      category: string;
      period: string;
      startUnit: number;
      endUnit: number;
      usage: number;
      rate: number;
      cost: number;
    }> = [];

    if (meterRecords.length > 0) {
      for (const rec of meterRecords) {
        const dt = new Date(rec.billDate || rec.endDate);
        const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const startU = Number(rec.startUnit || 0);
        const endU = Number(rec.endUnit || 0);
        const usage = Math.max(0, endU - startU);
        const rate = Number(rec.rate || 0);
        const cost = Number((usage * rate).toFixed(2));
        const bucket = classifyUtilityBucket(rec.meterType, rec.category);

        const m = ensureMonth(ym);
        if (bucket === 'electricity') {
          m.electricityUnits += usage;
          m.electricityCost += cost;
        } else if (bucket === 'water') {
          m.waterUnits += usage;
          m.waterCost += cost;
        } else {
          m.otherUnits += usage;
          m.otherCost += cost;
        }
        m.totalCost += cost;

        if (recentReadings.length < 15) {
          recentReadings.push({
            id: rec.id,
            meterNo: rec.meterNo,
            bucket,
            category: rec.category || rec.meterType,
            period: ym,
            startUnit: startU,
            endUnit: endU,
            usage: Number(usage.toFixed(2)),
            rate,
            cost,
          });
        }
      }
    } else if (readingHistory.length > 0) {
      const rateByMeter = new Map<string, number>();
      for (const um of utilityMeters) {
        rateByMeter.set(um.id, Number(um.ratePerUnit || 0));
      }
      const prevByMeter = new Map<string, number>();
      for (const rh of readingHistory) {
        const val = Number(rh.readingValue || 0);
        const prev = prevByMeter.get(rh.meterId);
        prevByMeter.set(rh.meterId, val);
        if (prev === undefined) continue;
        const usage = Math.max(0, val - prev);
        const rate = rateByMeter.get(rh.meterId) || 0;
        const cost = Number((usage * rate).toFixed(2));
        const dt = new Date(rh.endDate || rh.recordedAt);
        const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const bucket = classifyUtilityBucket(rh.meterType, null);

        const m = ensureMonth(ym);
        if (bucket === 'electricity') {
          m.electricityUnits += usage;
          m.electricityCost += cost;
        } else if (bucket === 'water') {
          m.waterUnits += usage;
          m.waterCost += cost;
        } else {
          m.otherUnits += usage;
          m.otherCost += cost;
        }
        m.totalCost += cost;

        recentReadings.unshift({
          id: rh.id,
          meterNo: rh.meterSerialNo,
          bucket,
          category: rh.meterType,
          period: ym,
          startUnit: prev,
          endUnit: val,
          usage: Number(usage.toFixed(2)),
          rate,
          cost,
        });
      }
    }

    const monthly = Array.from(monthMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-12)
      .map((m) => ({
        ...m,
        electricityUnits: Number(m.electricityUnits.toFixed(2)),
        electricityCost: Number(m.electricityCost.toFixed(2)),
        waterUnits: Number(m.waterUnits.toFixed(2)),
        waterCost: Number(m.waterCost.toFixed(2)),
        otherUnits: Number(m.otherUnits.toFixed(2)),
        otherCost: Number(m.otherCost.toFixed(2)),
        totalCost: Number(m.totalCost.toFixed(2)),
      }));

    const latest = monthly[monthly.length - 1] || null;
    const prev = monthly[monthly.length - 2] || null;

    const pct = (curr: number, before: number): number | null => {
      if (!before || before <= 0) return null;
      return Math.round(((curr - before) / before) * 100);
    };

    const metersMap = new Map<string, { meterNo: string; bucket: string; category: string; lastReading: number | null; rate: number | null }>();
    for (const um of utilityMeters) {
      metersMap.set(um.meterSerialNo, {
        meterNo: um.meterSerialNo,
        bucket: classifyUtilityBucket(um.meterType, null),
        category: um.meterType,
        lastReading: um.lastReading !== null ? Number(um.lastReading) : null,
        rate: um.ratePerUnit !== null ? Number(um.ratePerUnit) : null,
      });
    }
    for (const rec of meterRecords) {
      if (!metersMap.has(rec.meterNo)) {
        metersMap.set(rec.meterNo, {
          meterNo: rec.meterNo,
          bucket: classifyUtilityBucket(rec.meterType, rec.category),
          category: rec.category || rec.meterType,
          lastReading: Number(rec.endUnit || 0),
          rate: Number(rec.rate || 0),
        });
      }
    }

    return {
      unitNumber: resident.unit.unitNumber,
      currency,
      monthly,
      summary: {
        latestMonth: latest?.label || null,
        electricity: {
          currentUnits: latest?.electricityUnits ?? 0,
          prevUnits: prev?.electricityUnits ?? 0,
          pctChange: latest && prev ? pct(latest.electricityUnits, prev.electricityUnits) : null,
          currentCost: latest?.electricityCost ?? 0,
        },
        water: {
          currentUnits: latest?.waterUnits ?? 0,
          prevUnits: prev?.waterUnits ?? 0,
          pctChange: latest && prev ? pct(latest.waterUnits, prev.waterUnits) : null,
          currentCost: latest?.waterCost ?? 0,
        },
        totalCurrentCost: latest?.totalCost ?? 0,
        totalPrevCost: prev?.totalCost ?? 0,
        totalPctChange: latest && prev ? pct(latest.totalCost, prev.totalCost) : null,
      },
      meters: Array.from(metersMap.values()),
      recentReadings: recentReadings.slice(0, 15),
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // #2 PAYMENT RECEIPT SLIP UPLOAD (KBZPay / WavePay / Bank Transfer)
  // ═══════════════════════════════════════════════════════════════
  async submitPaymentProof(
    companyId: string,
    userId: string,
    invoiceId: string,
    dto: {
      paymentMethod: string;
      amount: number;
      referenceNo?: string;
      notes?: string;
      slipUrl: string;
    },
  ) {
    await this.ensurePaymentProofTable();
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) {
      throw AppError.validation('No tenant profile linked to this account');
    }

    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId, tenantId: resident.tenantId },
      select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, currency: true },
    });
    if (!invoice) {
      throw AppError.notFound('Invoice');
    }

    const allowedMethods: PaymentProofMethod[] = ['kbzpay', 'wavepay', 'ayapay', 'cbpay', 'bank_transfer', 'other'];
    const method = allowedMethods.includes(dto.paymentMethod as PaymentProofMethod)
      ? dto.paymentMethod
      : 'bank_transfer';
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw AppError.validation('Please enter a valid payment amount');
    }

    const id = crypto.randomUUID();
    const refNo = (dto.referenceNo || '').trim().slice(0, 100) || null;
    const notes = (dto.notes || '').trim().slice(0, 1000) || null;

    await prisma.$executeRaw`
      INSERT INTO "portal_payment_proofs" (
        "id", "company_id", "invoice_id", "tenant_id", "user_id",
        "payment_method", "amount", "reference_no", "notes", "slip_url", "status"
      )
      VALUES (
        ${id}::uuid, ${companyId}::uuid, ${invoice.id}::uuid, ${resident.tenantId}::uuid, ${userId}::uuid,
        ${method}, ${amount}, ${refNo}, ${notes}, ${dto.slipUrl}, 'pending'
      )
    `;

    return {
      id,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      paymentMethod: method,
      amount,
      referenceNo: refNo,
      notes,
      slipUrl: dto.slipUrl,
      status: 'pending',
    };
  }

  async getTenantPaymentProofs(companyId: string, userId: string) {
    await this.ensurePaymentProofTable();
    const resident = await this.getActiveResident(companyId, userId);
    if (!resident.tenantId) return [];

    const rows = await prisma.$queryRaw<any[]>`
      SELECT
        p."id",
        p."invoice_id" AS "invoiceId",
        i."invoice_number" AS "invoiceNumber",
        i."currency" AS "currency",
        p."payment_method" AS "paymentMethod",
        p."amount"::float AS "amount",
        p."reference_no" AS "referenceNo",
        p."notes",
        p."slip_url" AS "slipUrl",
        p."status",
        p."review_note" AS "reviewNote",
        p."reviewed_at" AS "reviewedAt",
        p."created_at" AS "createdAt"
      FROM "portal_payment_proofs" p
      LEFT JOIN "invoices" i ON i."id" = p."invoice_id"
      WHERE p."company_id" = ${companyId}::uuid
        AND p."tenant_id" = ${resident.tenantId}::uuid
      ORDER BY p."created_at" DESC
      LIMIT 50
    `;
    return rows.map((r) => ({
      ...r,
      slipUrl:
        typeof r.slipUrl === 'string' && r.slipUrl.startsWith('/storage/')
          ? `/api/v1${r.slipUrl}`
          : r.slipUrl,
    }));
  }

  async getAdminPaymentProofs(companyId: string, status?: string) {
    await this.ensurePaymentProofTable();
    const validStatus = status && ['pending', 'approved', 'rejected'].includes(status) ? status : null;

    const rows = validStatus
      ? await prisma.$queryRaw<any[]>`
          SELECT
            p."id",
            p."invoice_id" AS "invoiceId",
            i."invoice_number" AS "invoiceNumber",
            i."currency" AS "currency",
            i."total_amount"::float AS "invoiceTotal",
            p."tenant_id" AS "tenantId",
            COALESCE(t."company_name", CONCAT_WS(' ', t."first_name", t."last_name")) AS "tenantName",
            p."payment_method" AS "paymentMethod",
            p."amount"::float AS "amount",
            p."reference_no" AS "referenceNo",
            p."notes",
            p."slip_url" AS "slipUrl",
            p."status",
            p."review_note" AS "reviewNote",
            p."reviewed_at" AS "reviewedAt",
            p."created_at" AS "createdAt"
          FROM "portal_payment_proofs" p
          LEFT JOIN "invoices" i ON i."id" = p."invoice_id"
          LEFT JOIN "tenants" t ON t."id" = p."tenant_id"
          WHERE p."company_id" = ${companyId}::uuid AND p."status" = ${validStatus}
          ORDER BY p."created_at" DESC
          LIMIT 100
        `
      : await prisma.$queryRaw<any[]>`
          SELECT
            p."id",
            p."invoice_id" AS "invoiceId",
            i."invoice_number" AS "invoiceNumber",
            i."currency" AS "currency",
            i."total_amount"::float AS "invoiceTotal",
            p."tenant_id" AS "tenantId",
            COALESCE(t."company_name", CONCAT_WS(' ', t."first_name", t."last_name")) AS "tenantName",
            p."payment_method" AS "paymentMethod",
            p."amount"::float AS "amount",
            p."reference_no" AS "referenceNo",
            p."notes",
            p."slip_url" AS "slipUrl",
            p."status",
            p."review_note" AS "reviewNote",
            p."reviewed_at" AS "reviewedAt",
            p."created_at" AS "createdAt"
          FROM "portal_payment_proofs" p
          LEFT JOIN "invoices" i ON i."id" = p."invoice_id"
          LEFT JOIN "tenants" t ON t."id" = p."tenant_id"
          WHERE p."company_id" = ${companyId}::uuid
          ORDER BY p."created_at" DESC
          LIMIT 100
        `;

    return rows.map((r) => ({
      ...r,
      slipUrl:
        typeof r.slipUrl === 'string' && r.slipUrl.startsWith('/storage/')
          ? `/api/v1${r.slipUrl}`
          : r.slipUrl,
    }));
  }

  async reviewPaymentProof(
    companyId: string,
    reviewerId: string,
    proofId: string,
    action: 'approve' | 'reject',
    reviewNote?: string,
  ) {
    await this.ensurePaymentProofTable();
    const existing = await prisma.$queryRaw<any[]>`
      SELECT p."id", p."user_id" AS "userId", p."invoice_id" AS "invoiceId", p."amount"::float AS "amount",
             i."invoice_number" AS "invoiceNumber", i."currency" AS "currency"
      FROM "portal_payment_proofs" p
      LEFT JOIN "invoices" i ON i."id" = p."invoice_id"
      WHERE p."id" = ${proofId}::uuid AND p."company_id" = ${companyId}::uuid
      LIMIT 1
    `;
    const proof = existing[0];
    if (!proof) {
      throw AppError.notFound('Payment proof');
    }

    const nextStatus = action === 'approve' ? 'approved' : 'rejected';
    const note = (reviewNote || '').trim().slice(0, 500) || null;

    await prisma.$executeRaw`
      UPDATE "portal_payment_proofs"
      SET "status" = ${nextStatus},
          "reviewed_by" = ${reviewerId}::uuid,
          "reviewed_at" = NOW(),
          "review_note" = ${note}
      WHERE "id" = ${proofId}::uuid AND "company_id" = ${companyId}::uuid
    `;

    // Notify tenant on phone via Web Push (non-blocking)
    const invLabel = proof.invoiceNumber || 'your invoice';
    const title = action === 'approve' ? 'Payment Slip Approved' : 'Payment Slip Rejected';
    const body =
      action === 'approve'
        ? `Your payment proof for ${invLabel} (${proof.currency || 'MMK'} ${Number(proof.amount).toLocaleString()}) has been verified.`
        : `Your payment proof for ${invLabel} was declined${note ? `: ${note}` : '. Please re-upload a clear receipt.'}`;

    void webPushService.sendToPortalUser(proof.userId, {
      title,
      body,
      url: '/portal/invoices',
      tag: `pms-proof-${proofId}`,
    });

    return { id: proofId, status: nextStatus, reviewNote: note };
  }
}

export const portalExtrasService = new PortalExtrasService();
