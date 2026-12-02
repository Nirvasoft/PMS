-- Add unit_level column to units
ALTER TABLE "units"
  ADD COLUMN IF NOT EXISTS "unit_level" VARCHAR(30);

CREATE INDEX IF NOT EXISTS "idx_units_property_floor_type_level"
  ON "units" ("property_id", "floor_number", "unit_type", "unit_level");

-- Create rental_rate_setups table
CREATE TABLE IF NOT EXISTS "rental_rate_setups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "property_id" UUID NOT NULL,
  "rate_code" VARCHAR(50) NOT NULL,
  "unit_type" VARCHAR(50) NOT NULL,
  "floor_number" SMALLINT NOT NULL,
  "floor_label" VARCHAR(50),
  "unit_level" VARCHAR(30),
  "c_method" VARCHAR(20) NOT NULL DEFAULT 'fixed',
  "rate" DECIMAL(15, 2) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "rental_rate_setups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_rate_setups_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "rental_rate_setups_property_id_fkey"
    FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "rental_rate_setups_property_id_idx"
  ON "rental_rate_setups" ("property_id");

CREATE INDEX IF NOT EXISTS "rental_rate_setups_company_id_idx"
  ON "rental_rate_setups" ("company_id");

-- Enforce unique rate code per property (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_rental_rate_property_code"
  ON "rental_rate_setups" ("property_id", LOWER("rate_code"))
  WHERE "is_active" = true;

-- Enforce unique (property_id, floor_number, unit_type, unit_level) including NULL unit_level ('-')
CREATE UNIQUE INDEX IF NOT EXISTS "uq_rental_rate_property_match"
  ON "rental_rate_setups" ("property_id", "floor_number", "unit_type", COALESCE("unit_level", ''))
  WHERE "is_active" = true;
