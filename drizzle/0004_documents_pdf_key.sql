-- Nullable so scripts/move-pdfs-to-r2.ts can add it, backfill, and only then
-- let 0005 make it NOT NULL. IF NOT EXISTS also makes that script idempotent.
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "pdf_key" text;