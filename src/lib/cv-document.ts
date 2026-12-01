import type {
  ProfileData,
  ProfileEntry,
  ProfileGroup,
  ProfileSection,
  TailorResult,
  VariantData,
} from "@/lib/profile";
import { sectionEntryIds } from "@/lib/profile";
import type { CvDocument, CvEntry, CvSection } from "@/lib/latex/render";
import type { VariantRow } from "@/lib/db/schema";

export function variantToData(variant: VariantRow): VariantData {
  return {
    name: variant.name,
    track: variant.track,
    summary: variant.summary,
    sectionIds: variant.sectionIds,
    entryIds: variant.entryIds,
    options: { pageTarget: variant.options?.pageTarget === 2 ? 2 : 1 },
  };
}

export function defaultSectionIds(profile: ProfileData): string[] {
  return profile.sections.map((section) => section.id);
}

/**
 * The part of the memory a base CV or angle is allowed to draw from. Base and
 * angle builds are curated, but curation must respect the user's selection on
 * that page: only these sections and rows are visible to the model. Tailoring
 * is different — it deliberately sees the full memory with the angle as a hint.
 */
export function scopeProfileForVariant(profile: ProfileData, variant: VariantData): ProfileData {
  const byId = new Map(profile.sections.map((section) => [section.id, section]));
  const selected = new Set(variant.entryIds);

  const sections = variant.sectionIds
    .map((id) => byId.get(id))
    .filter((section): section is ProfileSection => Boolean(section))
    .map((section): ProfileSection | null => {
      if (section.kind === "text") return section.text.trim() ? section : null;
      if (section.kind === "groups") {
        const groups = section.groups.filter((group) => selected.has(group.id));
        return groups.length ? { ...section, groups } : null;
      }
      const entries = section.entries.filter((entry) => selected.has(entry.id));
      return entries.length ? { ...section, entries } : null;
    })
    .filter((section): section is ProfileSection => Boolean(section));

  return { ...profile, sections };
}

export function defaultEntryIds(profile: ProfileData): string[] {
  return profile.sections.flatMap(sectionEntryIds);
}

const EMPLOYMENT_TITLE =
  /experience|employment|work|career|placement|rotation|clinical|teaching|practice/i;

/**
 * Moves entries whose subheading names an employer into that employer's
 * `projects` list, so products built under one employer print nested beneath
 * that role instead of as separate rows in their own section. The memory stays
 * flat (a "Projects" row is a valid memory entry); this only shapes the layout.
 */
export function groupEmployerProjects(sections: CvSection[]): CvSection[] {
  const employers = new Map<string, CvEntry>();
  for (const section of sections) {
    if (section.kind !== "entries" || !EMPLOYMENT_TITLE.test(section.title)) continue;
    for (const entry of section.entries) {
      const name = entry.subheading.trim().toLowerCase();
      if (name && !employers.has(name)) employers.set(name, entry);
    }
  }
  if (!employers.size) return sections;

  return sections.flatMap((section) => {
    if (section.kind !== "entries" || EMPLOYMENT_TITLE.test(section.title)) {
      return [section];
    }
    const remaining: CvEntry[] = [];
    for (const entry of section.entries) {
      const employer = employers.get(entry.subheading.trim().toLowerCase());
      if (employer) {
        employer.projects = [...(employer.projects ?? []), entry];
      } else {
        remaining.push(entry);
      }
    }
    return remaining.length ? [{ ...section, entries: remaining }] : [];
  });
}

function selectSection(
  section: ProfileSection,
  selectedEntryIds: Set<string>,
): CvSection | null {
  if (section.kind === "text") {
    return section.text.trim()
      ? { id: section.id, title: section.title, kind: "text", text: section.text }
      : null;
  }

  if (section.kind === "groups") {
    const groups = section.groups.filter((group) => selectedEntryIds.has(group.id));
    return groups.length
      ? { id: section.id, title: section.title, kind: "groups", groups }
      : null;
  }

  const entries = section.entries.filter((entry) => selectedEntryIds.has(entry.id));
  return entries.length
    ? { id: section.id, title: section.title, kind: "entries", entries }
    : null;
}

export function buildVariantDocument(profile: ProfileData, variant: VariantData): CvDocument {
  const selected = new Set(variant.entryIds);
  const sections = groupEmployerProjects(
    variant.sectionIds
      .map((id) => profile.sections.find((section) => section.id === id))
      .filter((section): section is ProfileSection => Boolean(section))
      .map((section) => selectSection(section, selected))
      .filter((section): section is CvSection => Boolean(section)),
  );

  return {
    identity: profile.identity,
    headline: profile.headline,
    summary:
      variant.summary.trim() ||
      profile.summary.trim() ||
      profile.positioning[variant.track] ||
      "",
    sections,
  };
}

function tailoredEntries(result: TailorResult): Map<string, ProfileEntry> {
  const map = new Map<string, ProfileEntry>();
  for (const entry of result.document.entries) {
    map.set(entry.entryId, {
      id: entry.entryId,
      heading: "",
      subheading: "",
      location: "",
      start: "",
      end: "",
      current: false,
      summary: "",
      link: "",
      bullets: entry.bullets.map((bullet, index) => ({
        id: `${entry.entryId}-tailored-${index}`,
        text: bullet.text,
      })),
      tags: [],
    });
  }
  return map;
}

function tailoredGroups(result: TailorResult): Map<string, ProfileGroup[]> {
  const map = new Map<string, ProfileGroup[]>();
  for (const section of result.document.groups) {
    map.set(
      section.sectionId,
      section.groups.map((group, index) => ({
        id: `${section.sectionId}-tailored-${index}`,
        label: group.label,
        items: group.items,
      })),
    );
  }
  return map;
}

function tailoredTexts(result: TailorResult): Map<string, string> {
  return new Map(result.document.texts.map((section) => [section.sectionId, section.text]));
}

/**
 * Build the document the model wrote, from the full memory. A saved angle may
 * supply the fallback order and summary, but it never filters the evidence:
 * when the posting needs a row outside the angle, the model can use it.
 */
export function buildTailoredDocument(
  profile: ProfileData,
  result: TailorResult,
  prior?: VariantData | null,
): CvDocument {
  const generated = tailoredEntries(result);
  const generatedGroups = tailoredGroups(result);
  const generatedTexts = tailoredTexts(result);

  const knownSections = new Set(profile.sections.map((section) => section.id));
  const priorSections = (prior?.sectionIds ?? []).filter((id) => knownSections.has(id));
  const sectionIds = result.document.sectionOrder.length
    ? result.document.sectionOrder
    : priorSections.length
      ? priorSections
      : profile.sections.map((section) => section.id);

  const sections = groupEmployerProjects(
    sectionIds
      .map((id) => profile.sections.find((section) => section.id === id))
      .filter((section): section is ProfileSection => Boolean(section))
      .map((section): CvSection | null => {
        if (section.kind === "text") {
          const text = generatedTexts.get(section.id) ?? section.text;
          return text.trim()
            ? { id: section.id, title: section.title, kind: "text", text }
            : null;
        }

        if (section.kind === "groups") {
          const groups = generatedGroups.get(section.id) ?? section.groups;
          return groups.length
            ? { id: section.id, title: section.title, kind: "groups", groups }
            : null;
        }

        // If the model rewrote at least one entry in this section, respect its
        // selection. If it rewrote none, keep the section's rows rather than
        // return a blank CV; the measured fit loop trims overruns afterwards.
        const rewritten = section.entries.filter((entry) => generated.has(entry.id));
        const chosen = rewritten.length ? rewritten : section.entries;
        const entries = chosen.map((entry) => {
          const generatedEntry = generated.get(entry.id);
          return generatedEntry?.bullets.length
            ? { ...entry, bullets: generatedEntry.bullets }
            : entry;
        });
        return entries.length
          ? { id: section.id, title: section.title, kind: "entries", entries }
          : null;
      })
      .filter((section): section is CvSection => Boolean(section)),
  );

  return {
    identity: profile.identity,
    headline: profile.headline,
    summary:
      result.document.summary.trim() ||
      prior?.summary ||
      profile.summary ||
      (prior ? profile.positioning[prior.track] : "") ||
      "",
    sections,
  };
}

export function buildVariantLabel(variant: VariantData): string {
  return `${variant.name} — base CV`;
}
