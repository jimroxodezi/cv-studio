import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { assertSameOrigin, error, handleError, json, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { createDocument } from "@/lib/documents";
import { ensureProfile } from "@/lib/guards";
import { sourceDocument } from "@/lib/document-source";
import { pageTargetFor } from "@/lib/document-target";
import { atsWarnings } from "@/lib/truthfulness";
import { fitToTarget, isLengthInstruction } from "@/lib/fit";
import { editCv } from "@/lib/ai/edit";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  instruction: z.string().trim().min(3).max(2000),
});

type DocumentMeta = {
  document?: unknown;
  target?: number;
  edit?: unknown;
};

export async function POST(request: NextRequest, { params }: Params) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request, schema);

    const rows = await getDb()
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    const source = rows[0];
    if (!source || source.userId !== user.id) return error("That document could not be found.", 404);
    if (source.kind === "cover_letter") {
      return error("Cover letters are edited in the cover letter panel.", 400);
    }

    const startedAt = Date.now();
    const profile = await ensureProfile(user);
    const original = await sourceDocument(source, profile);
    const meta = (source.meta ?? {}) as DocumentMeta;
    const pageTarget = await pageTargetFor(user.id, source);

    const edited = await editCv({
      user,
      profile,
      document: original,
      instruction: body.instruction,
      pageCount: source.pageCount,
      pageTarget,
      // A prompt edit may add a missing section or row from the memory, e.g.
      // "add my Volunteering section". Invented facts are still refused.
      allowAdditions: true,
    });

    // Nothing visible changed: keep the version count down and explain why.
    if (!edited.changed) {
      return json({
        documentId: source.id,
        pageCount: source.pageCount,
        warnings: source.warnings,
        changes: [],
        notes: edited.notes,
        model: edited.model,
        atsPreview: source.atsText.slice(0, 2000),
      });
    }

    // A prompt edit is the edit, not a four-pass auto-fit loop. If the
    // instruction explicitly talked about pages or length, allow exactly one
    // trim pass so "stay within two pages" is honoured without turning every
    // edit into a multi-minute wait.
    const lengthInstruction = isLengthInstruction(body.instruction);
    // If the first model call was already slow, skip the optional trim pass
    // rather than risk a browser timeout. The warnings still report the fit.
    const budgetLeft = Date.now() - startedAt < 45_000;
    const fit = await fitToTarget({
      user,
      profile,
      document: edited.document,
      pageTarget,
      enforceTarget: lengthInstruction && budgetLeft,
      maxPasses: 1,
      maxTotalMs: 60_000,
    });
    const warnings = [
      ...new Set([
        ...edited.warnings,
        ...fit.trimWarnings,
        ...fit.compiled.warnings,
        ...atsWarnings(fit.compiled.pageCount, fit.compiled.atsText, pageTarget),
      ]),
    ];
    const changes = [...edited.changes, ...fit.trimChanges].slice(0, 12);

    const documentId = await createDocument(user.id, fit.compiled.pdf, {
      jobId: source.jobId,
      variantId: source.variantId,
      kind: source.kind,
      label: source.label,
      latex: fit.compiled.latex,
      pageCount: fit.compiled.pageCount,
      atsText: fit.compiled.atsText,
      warnings,
      meta: {
        ...meta,
        document: fit.document,
        editedFrom: source.id,
        edit: { instruction: body.instruction, changes },
        model: edited.model,
        target: pageTarget,
      },
    });

    return json({
      documentId,
      pageCount: fit.compiled.pageCount,
      warnings,
      changes,
      notes: edited.notes,
      model: edited.model,
      atsPreview: fit.compiled.atsText.slice(0, 2000),
    });
  } catch (err) {
    return handleError(err);
  }
}
