-- P2-3 Performance Indexes (100% non-destructive, idempotent)
-- Supports batched activity trace retention purge, per-user device lookups,
-- created_at-ordered receipts listing, receipt-reversal credit lookups,
-- unit-level queries on invoices/schedules/tickets, and SLA breach deduplication.

CREATE INDEX IF NOT EXISTS "user_activity_traces_created_at_idx" ON "user_activity_traces"("created_at");
CREATE INDEX IF NOT EXISTS "user_devices_user_id_idx" ON "user_devices"("user_id");
CREATE INDEX IF NOT EXISTS "receipts_company_id_created_at_idx" ON "receipts"("company_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "tenant_credits_source_type_source_id_idx" ON "tenant_credits"("source_type", "source_id");
CREATE INDEX IF NOT EXISTS "invoices_unit_id_idx" ON "invoices"("unit_id");
CREATE INDEX IF NOT EXISTS "billing_schedules_unit_id_idx" ON "billing_schedules"("unit_id");
CREATE INDEX IF NOT EXISTS "maintenance_tickets_unit_id_idx" ON "maintenance_tickets"("unit_id");
CREATE INDEX IF NOT EXISTS "sla_breach_events_ticket_id_breach_type_idx" ON "sla_breach_events"("ticket_id", "breach_type");
