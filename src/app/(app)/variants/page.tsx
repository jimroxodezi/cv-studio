import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { variants } from "@/lib/db/schema";
import { ensureProfile } from "@/lib/guards";
import { ensureBaseVariant } from "@/lib/base-cv";
import { profileHasContent } from "@/lib/profile";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { NewVariantForm } from "@/components/new-variant-form";
import { DeleteAngleButton } from "@/components/delete-angle-button";

export const dynamic = "force-dynamic";

export default async function VariantsPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const profile = await ensureProfile(user);
  const hasContent = profileHasContent(profile);
  const base = hasContent ? await ensureBaseVariant(user.id, profile) : null;
  const rows = await getDb()
    .select()
    .from(variants)
    .where(and(eq(variants.userId, user.id), eq(variants.isBase, false)))
    .orderBy(desc(variants.updatedAt));

  return (
    <div>
      <PageHeader
        eyebrow="Optional presets"
        title="Saved angles"
        description="Applications read your full memory by default. An angle is an optional nudge about how you usually position yourself — save one from a tailored CV, or create one here."
      />

      {!hasContent ? (
        <div className="mb-6">
          <EmptyState
            title="Your memory needs a section first"
            body="Angles select from the sections and entries in your career memory. Add or import at least one section, then come back."
            action={
              <Link href="/profile" className="btn-primary">
                Open career memory
              </Link>
            }
          />
        </div>
      ) : null}

      {base ? (
        <Card className="mb-6 flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-serif text-xl font-bold text-stone-900">Base CV</h2>
              <Badge tone="amber">canonical</Badge>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-stone-600">
              One general CV generated from your whole memory. Review it, edit it, or build the PDF.
            </p>
          </div>
          <Link href="/base" className="btn-secondary">
            Open base CV
          </Link>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {rows.length ? (
            rows.map((variant) => (
              <Card key={variant.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-serif text-xl font-bold text-stone-900">{variant.name}</h2>
                      <Badge tone="amber">{variant.track}</Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 max-w-2xl text-sm text-stone-600">
                      {variant.summary || "No summary override — uses the matching career angle or your default summary."}
                    </p>
                    <p className="mt-2 text-xs text-stone-500">
                      {variant.sectionIds.length} sections · {variant.entryIds.length} entries · updated{" "}
                      {variant.updatedAt.toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/variants/${variant.id}`} className="btn-secondary">
                      Open
                    </Link>
                    <DeleteAngleButton variantId={variant.id} />
                  </div>
                </div>
              </Card>
            ))
          ) : (
            <Card className="p-6 text-sm text-stone-500">
              No saved angles. Tailoring already uses your full memory; an angle is only useful when you
              genuinely market yourself differently. You can save one from a tailored CV.
            </Card>
          )}
        </div>
        <div>
          <NewVariantForm disabled={!hasContent} />
        </div>
      </div>
    </div>
  );
}
