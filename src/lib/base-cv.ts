import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { variants, type VariantRow } from "@/lib/db/schema";
import type { ProfileData } from "@/lib/profile";
import { defaultEntryIds, defaultSectionIds } from "@/lib/cv-document";
import { suggestPageTarget } from "@/lib/page-target";

export { experienceYears, suggestPageTarget } from "@/lib/page-target";

/**
 * The canonical base CV is a variant row flagged `isBase`. Exactly one can
 * exist per user (partial unique index). It is created lazily so accounts that
 * predate the flag get one the next time the dashboard or base page loads.
 *
 * A base starts as a selection of the whole memory. If a memory clear left it
 * empty, refill it once the memory has content again; that is the one repair
 * worth doing automatically, because an empty base has no purpose.
 */
export async function ensureBaseVariant(userId: string, profile: ProfileData): Promise<VariantRow> {
  const db = getDb();
  const allSections = defaultSectionIds(profile);
  const allEntries = defaultEntryIds(profile);

  const existing = await db
    .select()
    .from(variants)
    .where(and(eq(variants.userId, userId), eq(variants.isBase, true)))
    .limit(1);

  if (existing[0]) {
    const base = existing[0];
    const knownSections = new Set(allSections);
    const knownEntries = new Set(allEntries);
    let sectionIds = base.sectionIds.filter((id) => knownSections.has(id));
    let entryIds = base.entryIds.filter((id) => knownEntries.has(id));

    if (!sectionIds.length && allSections.length) sectionIds = allSections;
    if (!entryIds.length && allEntries.length) entryIds = allEntries;

    const same =
      sectionIds.length === base.sectionIds.length &&
      entryIds.length === base.entryIds.length &&
      sectionIds.every((id, index) => base.sectionIds[index] === id) &&
      entryIds.every((id, index) => base.entryIds[index] === id);

    if (same) return base;

    const rows = await db
      .update(variants)
      .set({ sectionIds, entryIds, updatedAt: new Date() })
      .where(eq(variants.id, base.id))
      .returning();
    return rows[0] ?? { ...base, sectionIds, entryIds };
  }

  await db
    .insert(variants)
    .values({
      userId,
      name: "Base CV",
      track: "general",
      summary: profile.summary || profile.positioning.general || "",
      sectionIds: allSections,
      entryIds: allEntries,
      options: { pageTarget: suggestPageTarget(profile) },
      isBase: true,
    })
    .onConflictDoNothing();

  const rows = await db
    .select()
    .from(variants)
    .where(and(eq(variants.userId, userId), eq(variants.isBase, true)))
    .limit(1);

  if (!rows[0]) throw new Error("Could not create the base CV.");
  return rows[0];
}

/**
 * A full import replaces the memory, so the canonical base should follow it:
 * every new section and row, and a page target suggested by the new history.
 * Angles keep their own selections (repointed separately).
 */
export async function resetBaseVariant(userId: string, profile: ProfileData): Promise<void> {
  await getDb()
    .update(variants)
    .set({
      sectionIds: defaultSectionIds(profile),
      entryIds: defaultEntryIds(profile),
      options: { pageTarget: suggestPageTarget(profile) },
      updatedAt: new Date(),
    })
    .where(and(eq(variants.userId, userId), eq(variants.isBase, true)));
}
