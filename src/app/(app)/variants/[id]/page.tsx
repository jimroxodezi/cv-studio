import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { ensureProfile, getOwnedVariant } from "@/lib/guards";
import { variantToData } from "@/lib/cv-document";
import { PageHeader } from "@/components/ui";
import { VariantEditor } from "@/components/variant-editor";
import { DeleteAngleButton } from "@/components/delete-angle-button";

export const dynamic = "force-dynamic";

export default async function VariantPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return null;
  const { id } = await params;
  const [profile, variant] = await Promise.all([ensureProfile(user), getOwnedVariant(user.id, id)]);
  if (variant.isBase) redirect("/base");

  return (
    <div>
      <PageHeader
        eyebrow="Saved angle"
        title={variant.name}
        description="An optional preset: it nudges positioning and preferred rows, but tailoring still reads your whole memory. The preview uses the same LaTeX template as every application."
        actions={
          <>
            <Link href="/variants" className="btn-secondary">
              All angles
            </Link>
            <Link href={`/jobs?fromVariant=${variant.id}`} className="btn-primary">
              Tailor a job
            </Link>
            <DeleteAngleButton variantId={variant.id} redirect label="Delete angle" className="btn-danger" />
          </>
        }
      />
      <VariantEditor variantId={variant.id} initial={variantToData(variant)} profile={profile} />
    </div>
  );
}
