import "server-only";
import { randomUUID } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { env } from "@/lib/env";

/**
 * PDFs live in a private Cloudflare R2 bucket, addressed by the key stored in
 * `documents.pdf_key`. Nothing here is public: downloads go through the app so
 * a signed-in owner is checked first and no expiring URL leaves the browser.
 *
 * R2 speaks the S3 API and accepts SigV4 requests signed with UNSIGNED-PAYLOAD,
 * which is exactly what aws4fetch sends. That avoids pulling the AWS SDK into
 * the image for three verbs.
 */

let client: AwsClient | null = null;

function getClient(): AwsClient {
  if (!client) {
    client = new AwsClient({
      accessKeyId: env.r2AccessKeyId,
      secretAccessKey: env.r2SecretAccessKey,
      service: "s3",
      region: "auto",
    });
  }
  return client;
}

function endpoint(): string {
  const base = env.r2Endpoint || `https://${env.r2AccountId}.r2.cloudflarestorage.com`;
  return base.replace(/\/$/, "");
}

function objectUrl(key: string): string {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `${endpoint()}/${encodeURIComponent(env.r2Bucket)}/${path}`;
}

/** A fresh key per write. Rebuilds get a new object, then delete the old one. */
export function newPdfKey(userId: string): string {
  return `documents/${userId}/${randomUUID()}.pdf`;
}

export async function putPdf(key: string, pdf: Buffer): Promise<void> {
  const bytes = new Uint8Array(pdf);
  const response = await getClient().fetch(objectUrl(key), {
    method: "PUT",
    headers: {
      "content-type": "application/pdf",
      // Next patches global fetch; when the body is a typed array it can end
      // up as a chunked stream, and R2 rejects that with 411. Be explicit.
      "content-length": String(bytes.byteLength),
    },
    body: bytes,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`R2 upload failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
}

/** Returns null only when the object is gone; other failures throw. */
export async function getPdf(key: string): Promise<Response | null> {
  const response = await getClient().fetch(objectUrl(key), { method: "GET" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 download failed (${response.status})`);
  return response;
}

export async function deletePdf(key: string): Promise<void> {
  const response = await getClient().fetch(objectUrl(key), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`R2 delete failed (${response.status})`);
  }
}

/** Best-effort batch delete for cascade paths. An orphan is not worth a 500. */
export async function deletePdfs(keys: string[]): Promise<void> {
  const results = await Promise.allSettled(keys.map((key) => deletePdf(key)));
  for (const result of results) {
    if (result.status === "rejected") console.error("[r2] could not delete a PDF:", result.reason);
  }
}
