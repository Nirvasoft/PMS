import crypto from 'crypto';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { webPushService } from '../notifications/services/web-push.service';
import { emitNotification } from '../../common/socket';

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
  private activityTableReady: Promise<void> | null = null;

  private async ensureActivityTable(): Promise<void> {
    if (!this.activityTableReady) {
      this.activityTableReady = (async () => {
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "portal_app_activity" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "user_id" UUID NOT NULL,
            "tenant_id" UUID,
            "resident_id" UUID,
            "is_installed" BOOLEAN NOT NULL DEFAULT FALSE,
            "platform" VARCHAR(30) NOT NULL DEFAULT 'web',
            "user_agent" VARCHAR(500),
            "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            "total_active_seconds" INTEGER NOT NULL DEFAULT 0,
            "session_count" INTEGER NOT NULL DEFAULT 1,
            "installed_at" TIMESTAMPTZ(6),
            "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "portal_app_activity_pkey" PRIMARY KEY ("id"),
            CONSTRAINT "portal_app_activity_company_user_key" UNIQUE ("company_id", "user_id")
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "portal_app_activity_company_seen_idx"
          ON "portal_app_activity" ("company_id", "last_seen_at" DESC)
        `);
      })().catch((err) => {
        this.activityTableReady = null;
        throw err;
      });
    }
    return this.activityTableReady;
  }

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
            COALESCE(NULLIF(t."company_name", ''), NULLIF(t."last_name", ''), t."first_name") AS "tenantName",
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
            COALESCE(NULLIF(t."company_name", ''), NULLIF(t."last_name", ''), t."first_name") AS "tenantName",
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

  // ═══════════════════════════════════════════════════════════════
  // TENANT PORTAL APP INSTALL & LIVE ACTIVITY MONITOR
  // ═══════════════════════════════════════════════════════════════
  async recordAppHeartbeat(
    companyId: string,
    userId: string,
    dto: {
      isInstalled?: boolean;
      platform?: string;
      deltaSeconds?: number;
      isNewSession?: boolean;
      userAgent?: string;
    },
  ) {
    await this.ensureActivityTable();
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
      select: { id: true, tenantId: true },
    });
    if (!resident) return { recorded: false };

    const id = crypto.randomUUID();
    const isInstalled = Boolean(dto.isInstalled);
    const allowedPlatforms = ['android', 'ios', 'desktop', 'web'];
    const platform = allowedPlatforms.includes(String(dto.platform || '').toLowerCase())
      ? String(dto.platform).toLowerCase()
      : 'web';
    const delta = Math.max(0, Math.min(120, Math.round(Number(dto.deltaSeconds) || 0)));
    const sessionInc = dto.isNewSession ? 1 : 0;
    const ua = (dto.userAgent || '').slice(0, 500) || null;

    await prisma.$executeRaw`
      INSERT INTO "portal_app_activity" (
        "id", "company_id", "user_id", "tenant_id", "resident_id",
        "is_installed", "platform", "user_agent", "last_seen_at",
        "total_active_seconds", "session_count", "installed_at"
      )
      VALUES (
        ${id}::uuid, ${companyId}::uuid, ${userId}::uuid, ${resident.tenantId}::uuid, ${resident.id}::uuid,
        ${isInstalled}, ${platform}, ${ua}, NOW(),
        ${delta}, ${Math.max(1, sessionInc)}, ${isInstalled ? new Date() : null}
      )
      ON CONFLICT ("company_id", "user_id")
      DO UPDATE SET
        "tenant_id" = COALESCE(EXCLUDED."tenant_id", "portal_app_activity"."tenant_id"),
        "resident_id" = COALESCE(EXCLUDED."resident_id", "portal_app_activity"."resident_id"),
        "is_installed" = ("portal_app_activity"."is_installed" OR EXCLUDED."is_installed"),
        "installed_at" = COALESCE("portal_app_activity"."installed_at", EXCLUDED."installed_at"),
        "platform" = EXCLUDED."platform",
        "user_agent" = COALESCE(EXCLUDED."user_agent", "portal_app_activity"."user_agent"),
        "last_seen_at" = NOW(),
        "total_active_seconds" = "portal_app_activity"."total_active_seconds" + ${delta},
        "session_count" = "portal_app_activity"."session_count" + ${sessionInc}
    `;

    return { recorded: true };
  }

  async getAdminAppMonitor(companyId: string, propertyId?: string) {
    await this.ensureActivityTable();

    // Ensure push_subscriptions check won't fail if table doesn't exist yet
    const hasPushTable = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables WHERE table_name = 'push_subscriptions'
      ) AS "exists"
    `;
    const pushTableExists = Boolean(hasPushTable[0]?.exists);

    const rows = pushTableExists
      ? await prisma.$queryRaw<any[]>`
          SELECT
            r."id" AS "residentId",
            r."tenant_id" AS "tenantId",
            r."user_id" AS "userId",
            COALESCE(NULLIF(t."company_name", ''), NULLIF(t."last_name", ''), NULLIF(r."last_name", ''), r."first_name", 'Tenant') AS "tenantName",
            COALESCE(u."email", r."email", t."email") AS "email",
            p."name" AS "propertyName",
            un."unit_number" AS "unitNumber",
            un."floor_number" AS "floorNumber",
            COALESCE(a."is_installed", FALSE) AS "isInstalled",
            a."installed_at" AS "installedAt",
            COALESCE(a."platform", 'web') AS "platform",
            a."last_seen_at" AS "lastSeenAt",
            COALESCE(a."total_active_seconds", 0)::int AS "totalActiveSeconds",
            COALESCE(a."session_count", 0)::int AS "sessionCount",
            (a."last_seen_at" IS NOT NULL AND a."last_seen_at" >= NOW() - INTERVAL '2 minutes') AS "isOnline",
            (SELECT COUNT(*)::int FROM "push_subscriptions" ps WHERE ps."user_id" = r."user_id") AS "pushDeviceCount"
          FROM "residents" r
          LEFT JOIN "tenants" t ON t."id" = r."tenant_id"
          LEFT JOIN "users" u ON u."id" = r."user_id"
          LEFT JOIN "properties" p ON p."id" = r."property_id"
          LEFT JOIN "units" un ON un."id" = r."unit_id"
          LEFT JOIN "portal_app_activity" a ON a."company_id" = r."company_id" AND a."user_id" = r."user_id"
          WHERE r."company_id" = ${companyId}::uuid
            AND r."is_active" = TRUE
            AND r."has_portal_access" = TRUE
            AND (${propertyId || null}::uuid IS NULL OR r."property_id" = ${propertyId || null}::uuid)
          ORDER BY
            (a."last_seen_at" IS NOT NULL AND a."last_seen_at" >= NOW() - INTERVAL '2 minutes') DESC,
            a."last_seen_at" DESC NULLS LAST,
            r."created_at" DESC
          LIMIT 200
        `
      : await prisma.$queryRaw<any[]>`
          SELECT
            r."id" AS "residentId",
            r."tenant_id" AS "tenantId",
            r."user_id" AS "userId",
            COALESCE(NULLIF(t."company_name", ''), NULLIF(t."last_name", ''), NULLIF(r."last_name", ''), r."first_name", 'Tenant') AS "tenantName",
            COALESCE(u."email", r."email", t."email") AS "email",
            p."name" AS "propertyName",
            un."unit_number" AS "unitNumber",
            un."floor_number" AS "floorNumber",
            COALESCE(a."is_installed", FALSE) AS "isInstalled",
            a."installed_at" AS "installedAt",
            COALESCE(a."platform", 'web') AS "platform",
            a."last_seen_at" AS "lastSeenAt",
            COALESCE(a."total_active_seconds", 0)::int AS "totalActiveSeconds",
            COALESCE(a."session_count", 0)::int AS "sessionCount",
            (a."last_seen_at" IS NOT NULL AND a."last_seen_at" >= NOW() - INTERVAL '2 minutes') AS "isOnline",
            0::int AS "pushDeviceCount"
          FROM "residents" r
          LEFT JOIN "tenants" t ON t."id" = r."tenant_id"
          LEFT JOIN "users" u ON u."id" = r."user_id"
          LEFT JOIN "properties" p ON p."id" = r."property_id"
          LEFT JOIN "units" un ON un."id" = r."unit_id"
          LEFT JOIN "portal_app_activity" a ON a."company_id" = r."company_id" AND a."user_id" = r."user_id"
          WHERE r."company_id" = ${companyId}::uuid
            AND r."is_active" = TRUE
            AND r."has_portal_access" = TRUE
            AND (${propertyId || null}::uuid IS NULL OR r."property_id" = ${propertyId || null}::uuid)
          ORDER BY
            (a."last_seen_at" IS NOT NULL AND a."last_seen_at" >= NOW() - INTERVAL '2 minutes') DESC,
            a."last_seen_at" DESC NULLS LAST,
            r."created_at" DESC
          LIMIT 200
        `;

    const items = rows.map((r) => ({
      residentId: r.residentId,
      tenantId: r.tenantId,
      userId: r.userId,
      tenantName: r.tenantName,
      email: r.email || '—',
      propertyName: r.propertyName || '—',
      unitNumber: r.unitNumber || '—',
      floorNumber: r.floorNumber !== null && r.floorNumber !== undefined ? Number(r.floorNumber) : null,
      isInstalled: Boolean(r.isInstalled),
      installedAt: r.installedAt || null,
      platform: r.platform || 'web',
      lastSeenAt: r.lastSeenAt || null,
      activeMinutes: Math.round(Number(r.totalActiveSeconds || 0) / 60),
      sessionCount: Number(r.sessionCount || 0),
      isOnline: Boolean(r.isOnline),
      pushEnabled: Number(r.pushDeviceCount || 0) > 0,
      pushDeviceCount: Number(r.pushDeviceCount || 0),
    }));

    const summary = {
      totalPortalUsers: items.length,
      installedCount: items.filter((i) => i.isInstalled).length,
      onlineNowCount: items.filter((i) => i.isOnline).length,
      pushEnabledCount: items.filter((i) => i.pushEnabled).length,
      totalActiveMinutes: items.reduce((acc, i) => acc + i.activeMinutes, 0),
    };

    return { summary, items };
  }

  /**
   * Send a custom push + in-app notification to Tenant Portal users
   * targeting: all portal tenants, a specific floor level, or a single tenant.
   */
  async sendAdminPortalPush(
    companyId: string,
    dto: {
      targetType: 'all' | 'floor' | 'tenant';
      propertyId?: string;
      floorNumber?: number;
      tenantId?: string;
      userId?: string;
      userIds?: string[];
      title: string;
      body: string;
    },
  ) {
    const title = String(dto.title || '').trim().slice(0, 120);
    const body = String(dto.body || '').trim().slice(0, 500);
    if (!title) throw AppError.validation('Notification title is required');
    if (!body) throw AppError.validation('Notification message is required');

    const targetType = dto.targetType || 'all';
    const propertyId = dto.propertyId?.trim() || null;

    let rows: Array<{ userId: string }> = [];

    if (targetType === 'tenant') {
      const cleanIds = Array.isArray(dto.userIds)
        ? dto.userIds.map((id) => String(id || '').trim()).filter(Boolean)
        : [];
      if (cleanIds.length > 0) {
        rows = cleanIds.map((userId) => ({ userId }));
      } else if (dto.userId?.trim()) {
        rows = [{ userId: dto.userId.trim() }];
      } else if (dto.tenantId?.trim()) {
        rows = await prisma.$queryRaw<Array<{ userId: string }>>`
          SELECT DISTINCT r."user_id" AS "userId"
          FROM "residents" r
          WHERE r."company_id" = ${companyId}::uuid
            AND r."tenant_id" = ${dto.tenantId.trim()}::uuid
            AND r."is_active" = TRUE
            AND r."has_portal_access" = TRUE
            AND r."user_id" IS NOT NULL
        `;
      } else {
        throw AppError.validation('Please select at least one tenant');
      }
    } else if (targetType === 'floor') {
      if (dto.floorNumber === undefined || dto.floorNumber === null || !Number.isFinite(Number(dto.floorNumber))) {
        throw AppError.validation('Please select a floor level');
      }
      const floorNum = Number(dto.floorNumber);
      // Match both primary resident unit floor AND any active leased unit on that floor (multi-unit aware)
      rows = await prisma.$queryRaw<Array<{ userId: string }>>`
        SELECT DISTINCT r."user_id" AS "userId"
        FROM "residents" r
        LEFT JOIN "units" un ON un."id" = r."unit_id"
        LEFT JOIN "leases" l
          ON l."company_id" = r."company_id"
          AND l."tenant_id" = r."tenant_id"
          AND l."status" IN ('active', 'expiring_soon', 'renewed')
          AND l."deleted_at" IS NULL
        LEFT JOIN "units" lun ON lun."id" = l."unit_id"
        WHERE r."company_id" = ${companyId}::uuid
          AND r."is_active" = TRUE
          AND r."has_portal_access" = TRUE
          AND r."user_id" IS NOT NULL
          AND (${propertyId}::uuid IS NULL OR r."property_id" = ${propertyId}::uuid)
          AND (un."floor_number" = ${floorNum} OR lun."floor_number" = ${floorNum})
      `;
    } else {
      rows = await prisma.$queryRaw<Array<{ userId: string }>>`
        SELECT DISTINCT r."user_id" AS "userId"
        FROM "residents" r
        WHERE r."company_id" = ${companyId}::uuid
          AND r."is_active" = TRUE
          AND r."has_portal_access" = TRUE
          AND r."user_id" IS NOT NULL
          AND (${propertyId}::uuid IS NULL OR r."property_id" = ${propertyId}::uuid)
      `;
    }

    const uniqueUserIds = Array.from(new Set(rows.map((r) => r.userId).filter(Boolean)));
    if (uniqueUserIds.length === 0) {
      throw AppError.validation('No active Tenant Portal users found for the selected target');
    }

    let deviceCount = 0;
    let pushSentCount = 0;
    let pushFailedCount = 0;
    let lastPushError: string | null = null;
    await Promise.all(
      uniqueUserIds.map(async (uid) => {
        try {
          const notif = await prisma.inAppNotification.create({
            data: {
              companyId,
              userId: uid,
              title,
              body,
              icon: 'bell',
              actionType: 'navigate',
              actionUrl: '/portal',
              entityType: 'announcement',
            },
          });
          emitNotification(uid, {
            id: notif.id,
            title: notif.title,
            body: notif.body,
            icon: notif.icon,
            actionUrl: notif.actionUrl,
          });
        } catch {
          // Continue even if in-app insert fails
        }
        const pushRes = await webPushService.sendToPortalUserDetailed(uid, {
          title,
          body,
          url: '/portal',
          tag: `pms-portal-msg-${Date.now()}`,
        });
        deviceCount += pushRes.deviceCount;
        pushSentCount += pushRes.sentCount;
        pushFailedCount += pushRes.failedCount;
        if (pushRes.lastError && !lastPushError) lastPushError = pushRes.lastError;
      }),
    );

    return {
      targetCount: uniqueUserIds.length,
      deviceCount,
      pushSentCount,
      pushFailedCount,
      lastPushError,
    };
  }
}

export const portalExtrasService = new PortalExtrasService();
