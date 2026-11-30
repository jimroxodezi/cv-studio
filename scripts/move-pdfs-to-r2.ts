#!/usr/bin/env node
/**
 * One-off move of the old `documents.pdf` bytea column into Cloudflare R2.
 *
 * Run this once against a database that still has the pdf column, before the
 * migration that drops it:
 *
 *   npm run r2:move
 *
 * It is idempotent: rows that already have a pdf_key are skipped, and the key
 * is derived from the document id so a retry overwrites the same object.
 * Set DATABASE_URL to the database you are moving (local, or Neon's direct
 * connection string with the pooler toggle off).
 */
import postgres from "postgres";
import { AwsClient } from "aws4fetch";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Set it in .env or the environment.`);
    process.exit(1);
  }
  return value;
}

type PendingRow = { id: string; user_id: string; pdf: Buffer };

async function main(): Promise<void> {
  const databaseUrl = required("DATABASE_URL");
  const accountId = required("R2_ACCOUNT_ID");
  const accessKeyId = required("R2_ACCESS_KEY_ID");
  const secretAccessKey = required("R2_SECRET_ACCESS_KEY");
  const bucket = required("R2_BUCKET");
  const endpoint = (process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/$/, "");

  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });

  function objectUrl(key: string): string {
    const path = key.split("/").map(encodeURIComponent).join("/");
    return `${endpoint}/${encodeURIComponent(bucket)}/${path}`;
  }

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 10, prepare: false });

  try {
    const [table] = await sql<{ exists: boolean }[]>`
      select to_regclass('public.documents') is not null as exists`;
    if (!table.exists) {
      console.log("No documents table yet — fresh database, nothing to move.");
      return;
    }

    const columns = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'documents'`;
    if (!columns.some((column) => column.column_name === "pdf")) {
      console.log("The pdf column is already gone — nothing to move.");
      return;
    }

    await sql`alter table documents add column if not exists pdf_key text`;

    const rows = await sql<PendingRow[]>`
      select id, user_id, pdf from documents
      where pdf_key is null and pdf is not null
      order by created_at`;

    console.log(`Moving ${rows.length} PDF(s) to R2 bucket "${bucket}" at ${endpoint}`);

    let moved = 0;
    for (const row of rows) {
      const key = `documents/${row.user_id}/${row.id}.pdf`;
      const bytes = new Uint8Array(row.pdf);
      const response = await client.fetch(objectUrl(key), {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: bytes,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Upload failed for ${row.id} (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
      }
      await sql`update documents set pdf_key = ${key} where id = ${row.id}`;
      moved += 1;
      console.log(`  ${row.id}  ${(bytes.length / 1024).toFixed(0)} KB`);
    }

    const [missing] = await sql<{ count: number }[]>`
      select count(*)::int as count from documents where pdf_key is null`;
    console.log(`Moved ${moved}; ${missing.count} document(s) still without a pdf_key.`);
    if (missing.count > 0) {
      console.error("Every document needs a pdf_key before migration 0005 can run.");
      process.exitCode = 1;
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
