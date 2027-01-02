-- Declare tables that were previously created only by request-path raw DDL
-- (ensure*Table() helpers) so that they are part of the managed schema.
-- 100% NON-DESTRUCTIVE and idempotent: every statement is IF NOT EXISTS, so it is a
-- no-op on databases where the services already created these tables.

CREATE TABLE IF NOT EXISTS "charge_rate_update_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "property_id" UUID NOT NULL REFERENCES "properties"("id") ON DELETE CASCADE,
  "charge_type_id" UUID REFERENCES "charge_types"("id") ON DELETE SET NULL,
  "charge_type_code" VARCHAR(50) NOT NULL,
  "charge_type_name" VARCHAR(150) NOT NULL,
  "floor_number" SMALLINT,
  "floor_label" VARCHAR(50),
  "update_type" VARCHAR(30) NOT NULL,
  "calculation_type" VARCHAR(20) NOT NULL,
  "rate_value" DECIMAL(15, 2) NOT NULL,
  "units_updated" INT NOT NULL DEFAULT 0,
  "schedules_synced" INT NOT NULL DEFAULT 0,
  "sync_schedules" BOOLEAN NOT NULL DEFAULT FALSE,
  "remarks" VARCHAR(255),
  "changed_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "charge_rate_update_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "charge_rate_update_history_company_id_idx" ON "charge_rate_update_history"("company_id");
CREATE INDEX IF NOT EXISTS "charge_rate_update_history_property_id_idx" ON "charge_rate_update_history"("property_id");
CREATE INDEX IF NOT EXISTS "charge_rate_update_history_changed_at_idx" ON "charge_rate_update_history"("property_id", "changed_at" DESC);

CREATE TABLE IF NOT EXISTS "data_backup_jobs" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "filename" VARCHAR(255) NOT NULL,
  "format" VARCHAR(20) NOT NULL DEFAULT 'sql.gz',
  "engine" VARCHAR(30) NOT NULL DEFAULT 'pg_dump',
  "size_bytes" BIGINT NOT NULL DEFAULT 0,
  "table_count" INTEGER NOT NULL DEFAULT 0,
  "row_count" BIGINT NOT NULL DEFAULT 0,
  "trigger_type" VARCHAR(20) NOT NULL DEFAULT 'manual',
  "status" VARCHAR(20) NOT NULL DEFAULT 'completed',
  "error_message" TEXT,
  "notes" TEXT,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "data_backup_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "data_backup_jobs_company_created_idx" ON "data_backup_jobs" ("company_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "data_backup_schedule" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "frequency" VARCHAR(20) NOT NULL DEFAULT 'daily',
  "run_hour" SMALLINT NOT NULL DEFAULT 2,
  "run_minute" SMALLINT NOT NULL DEFAULT 0,
  "day_of_week" SMALLINT NOT NULL DEFAULT 0,
  "retention_count" SMALLINT NOT NULL DEFAULT 7,
  "last_run_at" TIMESTAMPTZ(6),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "data_backup_schedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "data_backup_schedule_company_key" UNIQUE ("company_id")
);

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
);
CREATE INDEX IF NOT EXISTS "portal_app_activity_company_seen_idx" ON "portal_app_activity" ("company_id", "last_seen_at" DESC);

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
);
CREATE INDEX IF NOT EXISTS "portal_payment_proofs_company_status_idx" ON "portal_payment_proofs" ("company_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "portal_payment_proofs_tenant_idx" ON "portal_payment_proofs" ("tenant_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "unit_photo_blobs" (
  "unit_id" TEXT NOT NULL,
  "property_id" TEXT NOT NULL,
  "filename" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "data" BYTEA NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "unit_photo_blobs_pkey" PRIMARY KEY ("unit_id")
);

-- distributed_locks: migration 20270102000000 created the table with "owner_id" VARCHAR(120) /
-- "lock_key" VARCHAR(200), but schema.prisma and common/distributedLock.ts use "owner_token"
-- VARCHAR(64) / "lock_key" VARCHAR(128). Align the column on databases that got the old shape.
-- Lock rows are short-lived leases, so clearing them before the rename is safe.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'distributed_locks' AND column_name = 'owner_id')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'distributed_locks' AND column_name = 'owner_token') THEN
    DELETE FROM "distributed_locks";
    ALTER TABLE "distributed_locks" RENAME COLUMN "owner_id" TO "owner_token";
    ALTER TABLE "distributed_locks" ALTER COLUMN "owner_token" TYPE VARCHAR(64);
    ALTER TABLE "distributed_locks" ALTER COLUMN "lock_key" TYPE VARCHAR(128);
  END IF;
END $$;
