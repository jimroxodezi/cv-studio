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
import { refineDocument } from "@/lib/cv-refine";
import { renderBody } from "@/lib/latex/render";
import { compileCv } from "@/lib/latex/compile";
import { atsWarnings } from "@/lib/truthfulness";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  action: z.enum(["pin", "unpin", "exclude", "emphasise"]),
  kind: z.enum(["section", "entry"]),
  id: z.string().min(1).max(120),
});

type DocumentMeta = {
  document?: unknown;
  target?: number;
  track?: string;
  edit?: unknown;
};

async function ownedDocument(userId: string, id: string) {
  const rows = await getDb().select().from(documents).where(eq(documents.id, id)).limit(1);
  const row = rows[0];
  if (!row || row.userId !== userId) return null;
  return row;
}

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const row = await ownedDocument(user.id, id);
    if (!row) return error("That document could not be found.", 404);
    if (row.kind === "cover_letter") return error("Cover letters are edited in the cover letter panel.", 400);

    const profile = await ensureProfile(user);
    const document = await sourceDocument(row, profile);
    return json({
      document,
      pins: document.pins ?? { sectionIds: [], entryIds: [] },
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request, schema);
    const row = await ownedDocument(user.id, id);
    if (!row) return error("That document could not be found.", 404);
    if (row.kind === "cover_letter") return error("Cover letters are edited in the cover letter panel.", 400);

    const profile = await ensureProfile(user);
    const result = refineDocument(await sourceDocument(row, profile), body.action, body.kind, body.id);
    if (!result.ok) return error(result.error, 404);

    const { document, changes } = result;
    if (!changes.length) {
      return json({
        documentId: row.id,
        pageCount: row.pageCount,
        warnings: row.warnings,
        changes: [],
        atsPreview: row.atsText.slice(0, 2000),
        document,
      });
    }

    const target = await pageTargetFor(user.id, row);
    const compiled = await compileCv(renderBody(document));
    const warnings = [
      ...new Set([
        ...compiled.warnings,
        ...atsWarnings(compiled.pageCount, compiled.atsText, target),
      ]),
    ];
    const meta = (row.meta ?? {}) as DocumentMeta;

    const documentId = await createDocument(user.id, compiled.pdf, {
      jobId: row.jobId,
      variantId: row.variantId,
      kind: row.kind,
      label: row.label,
      latex: compiled.latex,
      pageCount: compiled.pageCount,
      atsText: compiled.atsText,
      warnings,
      meta: {
        ...meta,
        document,
        target,
        refinedFrom: row.id,
        edit: { instruction: changes.join(" "), changes },
      },
    });

    return json({
      documentId,
      pageCount: compiled.pageCount,
      warnings,
      changes,
      atsPreview: compiled.atsText.slice(0, 2000),
      document,
    });
  } catch (err) {
    return handleError(err);
  }
}
