import type { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { assertSameOrigin, error, handleError, json, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { jobs, variants } from "@/lib/db/schema";
import { createDocument } from "@/lib/documents";
import { ensureProfile, getOwnedJob, getOwnedVariant } from "@/lib/guards";
import { buildTailoredDocument, defaultEntryIds, defaultSectionIds, variantToData } from "@/lib/cv-document";
import { atsWarnings } from "@/lib/truthfulness";
import { fitToTarget } from "@/lib/fit";
import { tailorCv } from "@/lib/ai/tailor";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  variantId: z.string().uuid().optional(),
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

    const variantId = body.variantId ?? job.variantId ?? undefined;
    let variant = variantId ? await getOwnedVariant(user.id, variantId) : null;
    if (!variant) {
      const existing = await getDb()
        .select()
        .from(variants)
        .where(eq(variants.userId, user.id))
        .orderBy(desc(variants.updatedAt))
        .limit(1);
      variant = existing[0] ?? null;
    }
    if (!variant) {
      const created = await getDb()
        .insert(variants)
        .values({
          userId: user.id,
          name: "General",
          track: "general",
          summary: profile.summary || profile.positioning.general || "",
          sectionIds: defaultSectionIds(profile),
          entryIds: defaultEntryIds(profile),
          options: { pageTarget: 1 },
        })
        .returning();
      variant = created[0];
    }

    const notes = body.notes ?? job.notes;
    const tailored = await tailorCv({
      user,
      profile,
      variant: variantToData(variant),
      job: {
        company: job.company,
        role: job.role,
        description: job.description,
        notes,
      },
    });

    const doc = buildTailoredDocument(profile, variantToData(variant), tailored.result);
    const fit = await fitToTarget({
      user,
      profile,
      document: doc,
      pageTarget: variant.options.pageTarget,
      enforceTarget: true,
    });
    const warnings = [
      ...tailored.warnings,
      ...fit.trimWarnings,
      ...fit.compiled.warnings,
      ...atsWarnings(fit.compiled.pageCount, fit.compiled.atsText, variant.options.pageTarget),
    ];

    const documentId = await createDocument(user.id, fit.compiled.pdf, {
      jobId: job.id,
      variantId: variant.id,
      kind: "tailored",
      label: `${job.company || "Application"} — ${job.role || "tailored CV"}`,
      latex: fit.compiled.latex,
      pageCount: fit.compiled.pageCount,
      atsText: fit.compiled.atsText,
      warnings,
      meta: {
        track: tailored.result.analysis.track,
        model: tailored.model,
        target: variant.options.pageTarget,
        // The structured source is what prompt edits operate on.
        document: fit.document,
      },
    });

    await getDb()
      .update(jobs)
      .set({
        variantId: variant.id,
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
