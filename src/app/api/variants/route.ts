import type { NextRequest } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { assertSameOrigin, error, handleError, json, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { documents, jobs, variants } from "@/lib/db/schema";
import { ensureProfile } from "@/lib/guards";
import { defaultEntryIds, defaultSectionIds } from "@/lib/cv-document";
import { sourceDocument } from "@/lib/document-source";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  track: z.string().trim().min(1).max(60).optional().default("general"),
  summary: z.string().max(2000).optional(),
  /** Derive the angle from a good tailored CV instead of a blank selection. */
  fromDocumentId: z.string().uuid().optional(),
  pageTarget: z.union([z.literal(1), z.literal(2)]).optional(),
});

const deleteSchema = z.object({
  /** Typed by the user. Guards against an accidental wipe. */
  confirm: z.string().max(40).default(""),
});

export async function GET() {
  try {
    const user = await requireUser();
    const rows = await getDb()
      .select()
      .from(variants)
      .where(eq(variants.userId, user.id))
      .orderBy(desc(variants.updatedAt));
    return json({ variants: rows });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const body = await readJson(request, createSchema);
    const profile = await ensureProfile(user);

    let sectionIds = defaultSectionIds(profile);
    let entryIds = defaultEntryIds(profile);
    let summary = body.summary ?? profile.positioning[body.track] ?? profile.summary ?? "";
    let pageTarget: 1 | 2 = body.pageTarget ?? 1;
    let track = body.track;
    let sourceJobId: string | null = null;

    if (body.fromDocumentId) {
      const rows = await getDb()
        .select()
        .from(documents)
        .where(eq(documents.id, body.fromDocumentId))
        .limit(1);
      const source = rows[0];
      if (!source || source.userId !== user.id) return error("That document could not be found.", 404);
      if (source.kind === "cover_letter") {
        return error("Save an angle from a CV, not a cover letter.", 400);
      }
      sourceJobId = source.jobId;

      const doc = await sourceDocument(source, profile);
      sectionIds = doc.sections.map((section) => section.id);
      entryIds = [];
      for (const section of doc.sections) {
        if (section.kind === "entries") {
          for (const entry of section.entries) {
            entryIds.push(entry.id);
            for (const project of entry.projects ?? []) entryIds.push(project.id);
          }
        } else if (section.kind === "groups") {
          // Group ids are regenerated when the model rewrites a skills block.
          // Keep the memory's groups for that section instead of synthetic ids.
          const memorySection = profile.sections.find((item) => item.id === section.id);
          if (memorySection?.kind === "groups") {
            entryIds.push(...memorySection.groups.map((group) => group.id));
          }
        }
      }

      summary = body.summary ?? doc.summary ?? summary;
      const metaTrack = (source.meta as { track?: unknown }).track;
      if (track === "general" && typeof metaTrack === "string" && metaTrack.trim()) {
        track = metaTrack.trim().slice(0, 60);
      }
      const metaTarget = (source.meta as { target?: unknown }).target;
      pageTarget = body.pageTarget ?? (metaTarget === 2 ? 2 : 1);
    }

    const rows = await getDb()
      .insert(variants)
      .values({
        userId: user.id,
        name: body.name,
        track,
        summary,
        sectionIds,
        entryIds,
        options: { pageTarget },
        isBase: false,
      })
      .returning();

    // A saved angle from an application becomes that application's recorded
    // angle, so the job page and later tailoring start from the same preset.
    if (sourceJobId) {
      await getDb()
        .update(jobs)
        .set({ variantId: rows[0].id, updatedAt: new Date() })
        .where(and(eq(jobs.id, sourceJobId), eq(jobs.userId, user.id)));
    }

    return json({ variant: rows[0] }, 201);
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Delete every saved angle for the signed-in user. The canonical base CV is
 * permanent and is never touched. Applications and their built documents
 * survive: the job/document foreign keys are `set null`, so they are unlinked
 * rather than cascade-deleted. The career memory is untouched.
 */
export async function DELETE(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const body = await readJson(request, deleteSchema);

    if (body.confirm.trim().toUpperCase() !== "DELETE") {
      return error('Type "DELETE" to confirm you want to remove every saved angle.', 400);
    }

    const rows = await getDb()
      .delete(variants)
      .where(and(eq(variants.userId, user.id), eq(variants.isBase, false)))
      .returning({ id: variants.id });

    return json({ ok: true, deleted: rows.length });
  } catch (err) {
    return handleError(err);
  }
}
