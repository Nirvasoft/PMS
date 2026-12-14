-- Add billing_schedule_id to invoice_lines so schedule-generated invoice lines link
-- unambiguously to their source BillingSchedule for idempotency checks and void restoration.
ALTER TABLE "invoice_lines"
  ADD COLUMN IF NOT EXISTS "billing_schedule_id" UUID;

CREATE INDEX IF NOT EXISTS "invoice_lines_billing_schedule_id_idx"
  ON "invoice_lines" ("billing_schedule_id");

-- Ensure existing active/confirmed/paused meter-imported billing schedules use monthly cycle
-- regardless of property default cycle (e.g. semi_annual / quarterly).
UPDATE "billing_schedules"
SET "billing_cycle" = 'monthly'
WHERE "meter_no" IS NOT NULL
  AND "status" IN ('active', 'confirmed', 'paused')
  AND "billing_cycle" <> 'monthly';
