import type { NextRequest } from "next/server";
import { assertSameOrigin, handleError, json } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createDocument } from "@/lib/documents";
import { ensureProfile, getOwnedVariant } from "@/lib/guards";
import { buildVariantDocument, variantToData } from "@/lib/cv-document";
import { atsWarnings } from "@/lib/truthfulness";
import { fitToTarget } from "@/lib/fit";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await params;
    const variant = await getOwnedVariant(user.id, id);
    const profile = await ensureProfile(user);
    const data = variantToData(variant);
    const doc = buildVariantDocument(profile, data);
    const fit = await fitToTarget({
      user,
      profile,
      document: doc,
      pageTarget: data.options.pageTarget,
      enforceTarget: true,
    });
    const warnings = [
      ...fit.trimWarnings,
      ...fit.compiled.warnings,
      ...atsWarnings(fit.compiled.pageCount, fit.compiled.atsText, data.options.pageTarget),
    ];

    const documentId = await createDocument(user.id, fit.compiled.pdf, {
      variantId: variant.id,
      kind: "variant",
      label: variant.isBase ? "Base CV" : `${variant.name} — saved angle`,
      latex: fit.compiled.latex,
      pageCount: fit.compiled.pageCount,
      atsText: fit.compiled.atsText,
      warnings,
      // The structured source is what prompt edits operate on; without it,
      // an edit would have to guess what the PDF was built from.
      meta: { track: variant.track, target: data.options.pageTarget, document: fit.document },
    });

    return json({
      documentId,
      pageCount: fit.compiled.pageCount,
      warnings,
      // What the fit loop removed is part of the answer: a CV that reached the
      // page budget by cutting is worth explaining, not hiding.
      trimChanges: fit.trimChanges,
      passes: fit.passes,
      atsPreview: fit.compiled.atsText.slice(0, 2000),
    });
  } catch (err) {
    return handleError(err);
  }
}
