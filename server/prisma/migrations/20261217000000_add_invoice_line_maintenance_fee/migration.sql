-- Add maintenance_fee column to invoice_lines for meter maintenance charges
ALTER TABLE "invoice_lines"
ADD COLUMN IF NOT EXISTS "maintenance_fee" DECIMAL(15, 2) NOT NULL DEFAULT 0;
