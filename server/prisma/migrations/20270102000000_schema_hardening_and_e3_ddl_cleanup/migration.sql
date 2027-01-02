-- Schema Hardening, Composite Indexes & E-3 Runtime DDL Replacement
-- 100% NON-DESTRUCTIVE, idempotent PostgreSQL 15+ migration consolidating all schema.prisma updates
-- (A-9 multi-tenant uniques, A-13 distributed_locks, C-2 composite indexes,
--  E-3 payment_vouchers.lines_json + NULLS NOT DISTINCT uniques, E-5 Int upgrades).
-- Never drops any unmanaged tables (e.g. portal_app_activity, portal_payment_proofs, unit_photo_blobs).

-- 1. PaymentVoucher missing schema column (prevents prisma db push drift)
ALTER TABLE "payment_vouchers" ADD COLUMN IF NOT EXISTS "property_id" UUID REFERENCES "properties"("id") ON DELETE SET NULL;
ALTER TABLE "payment_vouchers" ADD COLUMN IF NOT EXISTS "lines_json" JSONB;
CREATE INDEX IF NOT EXISTS "payment_vouchers_property_id_idx" ON "payment_vouchers"("property_id");

-- 2. BillingSchedule columns managed via schema instead of request-path DDL
ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "current_bill_start_date" DATE;
ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "current_bill_end_date" DATE;
ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "pre_bill_start_date" DATE;
ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "pre_bill_end_date" DATE;
ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "schedule_type" VARCHAR(50) NOT NULL DEFAULT 'manual';
CREATE INDEX IF NOT EXISTS "billing_schedules_schedule_type_idx" ON "billing_schedules"("schedule_type");

-- 3. DistributedLock table for multi-instance cron coordination (A-13)
CREATE TABLE IF NOT EXISTS "distributed_locks" (
  "lock_key" VARCHAR(200) NOT NULL,
  "owner_id" VARCHAR(120) NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "distributed_locks_pkey" PRIMARY KEY ("lock_key")
);
CREATE INDEX IF NOT EXISTS "distributed_locks_expires_at_idx" ON "distributed_locks"("expires_at");

-- 4. A-9 Multi-tenant composite unique constraints (replacing global single-column uniques)
ALTER TABLE "journal_entries" DROP CONSTRAINT IF EXISTS "journal_entries_journal_number_key";
DROP INDEX IF EXISTS "journal_entries_journal_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "journal_entries_company_id_journal_number_key" ON "journal_entries"("company_id", "journal_number");

ALTER TABLE "maintenance_tickets" DROP CONSTRAINT IF EXISTS "maintenance_tickets_ticket_number_key";
DROP INDEX IF EXISTS "maintenance_tickets_ticket_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "maintenance_tickets_company_id_ticket_number_key" ON "maintenance_tickets"("company_id", "ticket_number");

ALTER TABLE "work_orders" DROP CONSTRAINT IF EXISTS "work_orders_wo_number_key";
DROP INDEX IF EXISTS "work_orders_wo_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "work_orders_company_id_wo_number_key" ON "work_orders"("company_id", "wo_number");

ALTER TABLE "purchase_requisitions" DROP CONSTRAINT IF EXISTS "purchase_requisitions_pr_number_key";
DROP INDEX IF EXISTS "purchase_requisitions_pr_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "purchase_requisitions_company_id_pr_number_key" ON "purchase_requisitions"("company_id", "pr_number");

ALTER TABLE "security_incidents" DROP CONSTRAINT IF EXISTS "security_incidents_incident_number_key";
DROP INDEX IF EXISTS "security_incidents_incident_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "security_incidents_company_id_incident_number_key" ON "security_incidents"("company_id", "incident_number");

ALTER TABLE "bylaw_violations" DROP CONSTRAINT IF EXISTS "bylaw_violations_violation_no_key";
DROP INDEX IF EXISTS "bylaw_violations_violation_no_key";
CREATE UNIQUE INDEX IF NOT EXISTS "bylaw_violations_company_id_violation_no_key" ON "bylaw_violations"("company_id", "violation_no");

ALTER TABLE "ap_invoices" DROP CONSTRAINT IF EXISTS "ap_invoices_ap_invoice_number_key";
DROP INDEX IF EXISTS "ap_invoices_ap_invoice_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ap_invoices_company_id_ap_invoice_number_key" ON "ap_invoices"("company_id", "ap_invoice_number");

ALTER TABLE "payment_vouchers" DROP CONSTRAINT IF EXISTS "payment_vouchers_voucher_number_key";
DROP INDEX IF EXISTS "payment_vouchers_voucher_number_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payment_vouchers_company_id_voucher_number_key" ON "payment_vouchers"("company_id", "voucher_number");

-- 5. E-5 PushSubscription index + Safe SmallInt -> Int widening
CREATE INDEX IF NOT EXISTS "push_subscriptions_company_id_user_id_idx" ON "push_subscriptions"("company_id", "user_id");

DO $$
DECLARE
  col_stmt TEXT;
  col_stmts TEXT[] := ARRAY[
    'ALTER TABLE "properties" ALTER COLUMN "total_units" TYPE INTEGER',
    'ALTER TABLE "document_shares" ALTER COLUMN "max_accesses" TYPE INTEGER',
    'ALTER TABLE "document_shares" ALTER COLUMN "access_count" TYPE INTEGER',
    'ALTER TABLE "crm_campaigns" ALTER COLUMN "total_leads" TYPE INTEGER',
    'ALTER TABLE "crm_campaigns" ALTER COLUMN "total_conversions" TYPE INTEGER',
    'ALTER TABLE "gto_submissions" ALTER COLUMN "transaction_count" TYPE INTEGER',
    'ALTER TABLE "user_activity_traces" ALTER COLUMN "pages_visited" TYPE INTEGER',
    'ALTER TABLE "visitor_passes" ALTER COLUMN "max_uses" TYPE INTEGER',
    'ALTER TABLE "visitor_passes" ALTER COLUMN "use_count" TYPE INTEGER',
    'ALTER TABLE "mall_properties" ALTER COLUMN "total_shops" TYPE INTEGER',
    'ALTER TABLE "condo_resolutions" ALTER COLUMN "votes_for" TYPE INTEGER',
    'ALTER TABLE "condo_resolutions" ALTER COLUMN "votes_against" TYPE INTEGER',
    'ALTER TABLE "condo_resolutions" ALTER COLUMN "votes_abstain" TYPE INTEGER',
    'ALTER TABLE "condo_resolutions" ALTER COLUMN "total_votes" TYPE INTEGER',
    'ALTER TABLE "webhook_endpoints" ALTER COLUMN "failure_count" TYPE INTEGER',
    'ALTER TABLE "api_keys" ALTER COLUMN "rate_limit_rpm" TYPE INTEGER'
  ];
BEGIN
  FOREACH col_stmt IN ARRAY col_stmts LOOP
    BEGIN
      EXECUTE col_stmt;
    EXCEPTION WHEN undefined_table OR undefined_column THEN
      RAISE NOTICE 'Skipping column widening (not present): %', col_stmt;
    END;
  END LOOP;
END $$;

-- 6. C-2 Composite companyId indexes on high-volume tables
CREATE INDEX IF NOT EXISTS "units_company_id_idx" ON "units"("company_id");
CREATE INDEX IF NOT EXISTS "units_company_id_property_id_status_idx" ON "units"("company_id", "property_id", "status");
CREATE INDEX IF NOT EXISTS "leases_company_id_status_idx" ON "leases"("company_id", "status");
CREATE INDEX IF NOT EXISTS "leases_company_id_property_id_status_idx" ON "leases"("company_id", "property_id", "status");
CREATE INDEX IF NOT EXISTS "workflow_instances_company_id_status_idx" ON "workflow_instances"("company_id", "status");
CREATE INDEX IF NOT EXISTS "billing_schedules_company_id_idx" ON "billing_schedules"("company_id");
CREATE INDEX IF NOT EXISTS "billing_schedules_company_id_status_next_billing_date_idx" ON "billing_schedules"("company_id", "status", "next_billing_date");
CREATE INDEX IF NOT EXISTS "invoices_company_id_status_idx" ON "invoices"("company_id", "status");
CREATE INDEX IF NOT EXISTS "invoices_company_id_property_id_status_idx" ON "invoices"("company_id", "property_id", "status");
CREATE INDEX IF NOT EXISTS "receipts_company_id_status_idx" ON "receipts"("company_id", "status");
CREATE INDEX IF NOT EXISTS "receipts_company_id_property_id_receipt_date_idx" ON "receipts"("company_id", "property_id", "receipt_date");
CREATE INDEX IF NOT EXISTS "tenant_credits_company_id_idx" ON "tenant_credits"("company_id");
CREATE INDEX IF NOT EXISTS "tenant_credits_company_id_tenant_id_idx" ON "tenant_credits"("company_id", "tenant_id");
CREATE INDEX IF NOT EXISTS "maintenance_tickets_company_id_status_idx" ON "maintenance_tickets"("company_id", "status");
CREATE INDEX IF NOT EXISTS "work_orders_company_id_idx" ON "work_orders"("company_id");
CREATE INDEX IF NOT EXISTS "work_orders_company_id_status_idx" ON "work_orders"("company_id", "status");
CREATE INDEX IF NOT EXISTS "ap_invoices_company_id_status_idx" ON "ap_invoices"("company_id", "status");

-- 7. E-3 Nullable composite unique guards using PostgreSQL 15+ NULLS NOT DISTINCT
-- Guarded per-index so legacy databases with pre-existing duplicate NULL rows log a notice instead of aborting.
DO $$
DECLARE
  idx_stmt TEXT;
  idx_list TEXT[] := ARRAY[
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_charge_categories_nulls_nd" ON "charge_categories" ("code", "company_id", "property_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_charge_types_nulls_nd" ON "charge_types" ("code", "company_id", "property_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_department_centers_nulls_nd" ON "department_centers" ("code", "company_id", "property_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_cost_centers_nulls_nd" ON "cost_centers" ("code", "company_id", "property_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_payment_methods_nulls_nd" ON "payment_methods" ("code", "company_id", "property_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_gl_accounts_nulls_nd" ON "gl_accounts" ("code", "company_id", "property_id", "department_center_id", "cost_center_id") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_integration_configs_nulls_nd" ON "integration_configs" ("company_id", "property_id", "integration_type") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_receipts_nulls_nd" ON "receipts" ("company_id", "property_id", "receipt_number") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_tenants_nulls_nd" ON "tenants" ("company_id", "property_id", "code") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_invoices_nulls_nd" ON "invoices" ("company_id", "property_id", "invoice_number") NULLS NOT DISTINCT',
    'CREATE UNIQUE INDEX IF NOT EXISTS "uq_currency_rates_nulls_nd" ON "currency_rates" ("property_id", "base_currency", "currency", "effective_date") NULLS NOT DISTINCT'
  ];
BEGIN
  FOREACH idx_stmt IN ARRAY idx_list LOOP
    BEGIN
      EXECUTE idx_stmt;
    EXCEPTION WHEN unique_violation OR feature_not_supported THEN
      RAISE NOTICE 'Skipping nullable unique index creation due to existing duplicates or PG version: %', idx_stmt;
    END;
  END LOOP;
END $$;
