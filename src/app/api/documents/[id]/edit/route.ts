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
import { fitToTarget } from "@/lib/fit";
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

    // The prompt edit is the edit. Do not spend four more model calls trying
    // to auto-trim the result: compile it, keep the user's instruction, and
    // warn if it still runs past the target. This is the difference between a
    // 10-second edit and a multi-minute one.
    const fit = await fitToTarget({
      user,
      profile,
      document: edited.document,
      pageTarget,
      enforceTarget: false,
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
