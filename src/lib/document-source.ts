import "server-only";
import type { DocumentRow } from "@/lib/db/schema";
import { UserError } from "@/lib/api";
import { getOwnedJob, getOwnedVariant } from "@/lib/guards";
import { buildTailoredDocument, buildVariantDocument, variantToData } from "@/lib/cv-document";
import { storedCvDocument } from "@/lib/cv-edit";
import type { CvDocument } from "@/lib/latex/render";
import type { ProfileData } from "@/lib/profile";

/**
 * The structured CV a compiled document was built from.
 *
 * New documents store it in `meta.document`. Older ones are rebuilt from the
 * job result or the variant they came from. Tailored documents no longer need
 * the variant: the model's structured result plus the full memory is enough.
 */
export async function sourceDocument(row: DocumentRow, profile: ProfileData): Promise<CvDocument> {
  const stored = storedCvDocument(row.meta);
  if (stored) return stored;

  if (row.kind === "tailored" && row.jobId) {
    const job = await getOwnedJob(row.userId, row.jobId);
    if (!job.result) {
      throw new UserError("This version has no editable source. Tailor the CV again, then edit the new version.", 409);
    }
    return buildTailoredDocument(profile, job.result);
  }

  if (row.kind === "variant" && row.variantId) {
    const variant = await getOwnedVariant(row.userId, row.variantId);
    return buildVariantDocument(profile, variantToData(variant));
  }

  throw new UserError(
    "This version was built before prompt edits existed. Rebuild the CV, then edit it.",
    409,
  );
}
