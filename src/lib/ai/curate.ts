import "server-only";
import type { ProfileData, TailorResult, VariantData } from "@/lib/profile";
import { baseCvResultSchema } from "@/lib/profile";
import type { UserRow } from "@/lib/db/schema";
import { completeJson, resolveProvider } from "@/lib/ai/provider";
import { BASE_CV_SYSTEM, baseCvPrompt } from "@/lib/ai/prompts";
import { assertGenerationQuota, recordUsage } from "@/lib/rate-limit";
import { buildTailoredDocument, buildVariantDocument } from "@/lib/cv-document";
import { findClaimWarnings } from "@/lib/truthfulness";
import type { CvDocument } from "@/lib/latex/render";

/**
 * The model can still over-produce roles, nested products and skill items. Cap
 * them deterministically so a base CV reads like a summary, not a project
 * index. The model's order is treated as strongest-first.
 *
 * Role: 4 bullets. Project section: 2 bullets. Nested product under an
 * employer: at most two, one bullet each.
 */
function capBaseDetail(document: CvDocument): CvDocument {
  return {
    ...document,
    sections: document.sections.map((section) => {
      if (section.kind !== "entries") return section;
      const isProjectSection = /project/i.test(section.title);
      return {
        ...section,
        entries: section.entries.map((entry) => ({
          ...entry,
          bullets: entry.bullets.slice(0, isProjectSection ? 2 : 4),
          projects: entry.projects?.slice(0, 2).map((project) => ({
            ...project,
            bullets: project.bullets.slice(0, 1),
          })),
        })),
      };
    }),
  };
}

function capSkillDetail(document: CvDocument, maxGroups = 5, maxItems = 8): CvDocument {
  return {
    ...document,
    sections: document.sections.map((section) =>
      section.kind === "groups"
        ? {
            ...section,
            groups: section.groups.slice(0, maxGroups).map((group) => ({
              ...group,
              items: group.items.slice(0, maxItems),
            })),
          }
        : section,
    ),
  };
}

function indexProfile(profile: ProfileData) {
  const sections = new Set<string>();
  const entries = new Set<string>();
  const groupSections = new Set<string>();
  const textSections = new Set<string>();
  for (const section of profile.sections) {
    sections.add(section.id);
    if (section.kind === "entries") for (const entry of section.entries) entries.add(entry.id);
    else if (section.kind === "groups") groupSections.add(section.id);
    else textSections.add(section.id);
  }
  return { sections, entries, groupSections, textSections };
}

/**
 * Drafts a general CV from a scoped memory. Unlike tailoring, there is no job
 * posting: the brief is "the strongest concise general CV". The scope is the
 * base/angle's selected sections and rows, so the editor's checkboxes still
 * mean something.
 */
export async function curateBaseCv(options: {
  user: UserRow;
  profile: ProfileData;
  variant: VariantData;
}): Promise<{ document: CvDocument; warnings: string[]; model: string }> {
  const config = resolveProvider(options.user);
  await assertGenerationQuota(options.user.id, config.usedServerKey);

  const result = await completeJson({
    config,
    system: BASE_CV_SYSTEM,
    user: baseCvPrompt(options.profile, options.variant, options.variant.options.pageTarget),
    maxTokens: 6000,
    validate: (value) => baseCvResultSchema.parse(value),
  });

  const index = indexProfile(options.profile);
  result.document.entries = result.document.entries.filter((entry) => index.entries.has(entry.entryId));
  result.document.groups = result.document.groups.filter((section) => index.groupSections.has(section.sectionId));
  result.document.texts = result.document.texts.filter((section) => index.textSections.has(section.sectionId));
  result.document.sectionOrder = result.document.sectionOrder.filter((id) => index.sections.has(id));

  const usable =
    result.document.entries.length || result.document.groups.length || result.document.texts.length;
  if (!usable) {
    return {
      document: buildVariantDocument(options.profile, options.variant),
      warnings: ["The model returned no usable rows; the selected memory was used as-is."],
      model: config.model,
    };
  }

  // Reuse the tailoring result shape so the same merge rules apply. There is no
  // job analysis to display; the CV page ignores those fields.
  const tailoredLike: TailorResult = {
    analysis: {
      track: options.variant.track,
      seniority: "",
      keywords: [],
      requirements: [],
      gaps: [],
      angle: "",
    },
    document: result.document,
    keywordCoverage: [],
    gaps: [],
    notes: result.notes,
  };

  const document = capSkillDetail(
    capBaseDetail(buildTailoredDocument(options.profile, tailoredLike, options.variant)),
  );
  const warnings = findClaimWarnings(options.profile, tailoredLike);

  await recordUsage(options.user.id, "base", config.model, config.usedServerKey);
  return { document, warnings, model: config.model };
}
