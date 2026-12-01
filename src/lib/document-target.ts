import "server-only";
import { getOwnedJob, getOwnedVariant } from "@/lib/guards";

type DocumentMeta = {
  target?: number;
};

/**
 * The page ceiling a compiled document was built with. New documents store it
 * in `meta.target`; older ones fall back to the application or the angle they
 * came from. Without this, an edit to a two-page old document would silently
 * assume one page and could trigger an unnecessary trim.
 */
export async function pageTargetFor(
  userId: string,
  row: { jobId: string | null; variantId: string | null; meta: unknown },
): Promise<1 | 2> {
  const meta = (row.meta ?? {}) as DocumentMeta;
  if (meta.target === 2) return 2;
  if (meta.target === 1) return 1;
  if (row.jobId) {
    const job = await getOwnedJob(userId, row.jobId);
    return job.pageTarget === 2 ? 2 : 1;
  }
  if (row.variantId) {
    const variant = await getOwnedVariant(userId, row.variantId);
    return variant.options.pageTarget === 2 ? 2 : 1;
  }
  return 1;
}
