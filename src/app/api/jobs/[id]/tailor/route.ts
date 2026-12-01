import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { assertSameOrigin, error, handleError, json, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { jobs } from "@/lib/db/schema";
import { createDocument } from "@/lib/documents";
import { ensureProfile, getOwnedJob, getOwnedVariant } from "@/lib/guards";
import { buildTailoredDocument, variantToData } from "@/lib/cv-document";
import { atsWarnings } from "@/lib/truthfulness";
import { fitToTarget } from "@/lib/fit";
import { tailorCv } from "@/lib/ai/tailor";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  /** An optional saved angle. Omitting it tailors from the full memory. */
  variantId: z.string().uuid().nullable().optional(),
  notes: z.string().max(5000).optional(),
});

export async function POST(request: NextRequest, { params }: Params) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await params;
    const job = await getOwnedJob(user.id, id);
    const body = await readJson(request, schema);
    const profile = await ensureProfile(user);

    if (!profile.sections.some((section) => section.entries.length || section.groups.length || section.text.trim())) {
      return error("Add at least one section to your career memory before tailoring.", 400);
    }
    if (job.description.trim().length < 40) {
      return error("Add the job description first.", 400);
    }

    // The application owns the page target. A saved angle is optional and only
    // nudges positioning; the model always reads the full memory.
    const pageTarget = job.pageTarget === 2 ? 2 : 1;
    const variantId = body.variantId === undefined ? (job.variantId ?? undefined) : body.variantId ?? undefined;
    const variant = variantId ? await getOwnedVariant(user.id, variantId) : null;
    const prior = variant ? variantToData(variant) : null;

    const notes = body.notes ?? job.notes;
    const tailored = await tailorCv({
      user,
      profile,
      variant: prior,
      job: {
        company: job.company,
        role: job.role,
        description: job.description,
        notes,
      },
      pageTarget,
    });

    const doc = buildTailoredDocument(profile, tailored.result, prior);
    const fit = await fitToTarget({
      user,
      profile,
      document: doc,
      pageTarget,
      enforceTarget: true,
    });
    const warnings = [
      ...tailored.warnings,
      ...fit.trimWarnings,
      ...fit.compiled.warnings,
      ...atsWarnings(fit.compiled.pageCount, fit.compiled.atsText, pageTarget),
    ];

    const documentId = await createDocument(user.id, fit.compiled.pdf, {
      jobId: job.id,
      variantId: variant?.id ?? null,
      kind: "tailored",
      label: `${job.company || "Application"} — ${job.role || "tailored CV"}`,
      latex: fit.compiled.latex,
      pageCount: fit.compiled.pageCount,
      atsText: fit.compiled.atsText,
      warnings,
      meta: {
        track: tailored.result.analysis.track,
        model: tailored.model,
        target: pageTarget,
        // The structured source is what prompt edits operate on.
        document: fit.document,
      },
    });

    await getDb()
      .update(jobs)
      .set({
        variantId: variant?.id ?? null,
        notes,
        status: "tailored",
        analysis: tailored.result.analysis,
        result: tailored.result,
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, job.id));

    return json({
      documentId,
      pageCount: fit.compiled.pageCount,
      warnings,
      // Surface what the automatic fit loop cut, so the result is explainable.
      trimChanges: fit.trimChanges,
      passes: fit.passes,
      analysis: tailored.result.analysis,
      keywordCoverage: tailored.result.keywordCoverage,
      gaps: tailored.result.gaps,
      notes: tailored.result.notes,
      model: tailored.model,
    });
  } catch (err) {
    return handleError(err);
  }
}
