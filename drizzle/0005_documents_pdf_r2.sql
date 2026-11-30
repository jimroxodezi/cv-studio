-- Fails (and the migration transaction rolls back) if any document still has
-- no R2 key, so the pdf column can never disappear before its PDF is safe.
ALTER TABLE "documents" ALTER COLUMN "pdf_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN IF EXISTS "pdf";