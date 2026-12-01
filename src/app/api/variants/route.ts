import type { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { assertSameOrigin, error, handleError, json, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { variants } from "@/lib/db/schema";
import { ensureProfile } from "@/lib/guards";
import { defaultEntryIds, defaultSectionIds } from "@/lib/cv-document";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  track: z.string().trim().min(1).max(60),
  summary: z.string().max(2000).optional(),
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

    const rows = await getDb()
      .insert(variants)
      .values({
        userId: user.id,
        name: body.name,
        track: body.track,
        summary: body.summary ?? profile.positioning[body.track] ?? profile.summary ?? "",
        sectionIds: defaultSectionIds(profile),
        entryIds: defaultEntryIds(profile),
        options: { pageTarget: 1 },
      })
      .returning();

    return json({ variant: rows[0] }, 201);
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Delete every variant for the signed-in user. Applications and their built
 * documents survive: the job/document foreign keys are `set null`, so they are
 * unlinked rather than cascade-deleted. The career memory is untouched.
 */
export async function DELETE(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const body = await readJson(request, deleteSchema);

    if (body.confirm.trim().toUpperCase() !== "DELETE") {
      return error('Type "DELETE" to confirm you want to remove every variant.', 400);
    }

    const rows = await getDb()
      .delete(variants)
      .where(eq(variants.userId, user.id))
      .returning({ id: variants.id });

    return json({ ok: true, deleted: rows.length });
  } catch (err) {
    return handleError(err);
  }
}
