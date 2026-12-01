import Link from "next/link";
import { getSessionUser } from "@/lib/auth";
import { ensureProfile } from "@/lib/guards";
import { ensureBaseVariant } from "@/lib/base-cv";
import { variantToData } from "@/lib/cv-document";
import { profileHasContent } from "@/lib/profile";
import { EmptyState, PageHeader } from "@/components/ui";
import { VariantEditor } from "@/components/variant-editor";

export const dynamic = "force-dynamic";

export default async function BaseCvPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const profile = await ensureProfile(user);

  if (!profileHasContent(profile)) {
    return (
      <div>
        <PageHeader
          eyebrow="Canonical CV"
          title="Base CV"
          description="One general CV generated from your whole career memory."
        />
        <EmptyState
          title="Your memory is empty"
          body="Import a dump or add a few sections first. The base CV is generated from the same memory every application uses."
          action={
            <Link href="/profile/import" className="btn-primary">
              Import a dump
            </Link>
          }
        />
      </div>
    );
  }

  const base = await ensureBaseVariant(user.id, profile);

  return (
    <div>
      <PageHeader
        eyebrow="Canonical CV"
        title="Base CV"
        description="One general CV generated from your whole career memory. Applications select from the posting and this memory; this page is the stable copy you review and edit."
        actions={
          <>
            <Link href="/variants" className="btn-secondary">
              Saved angles
            </Link>
            <Link href="/jobs" className="btn-primary">
              Tailor a CV
            </Link>
          </>
        }
      />
      <VariantEditor variantId={base.id} initial={variantToData(base)} profile={profile} isBase />
    </div>
  );
}
