import type { CvDocument } from "@/lib/latex/render";

export type RefineAction = "pin" | "unpin" | "exclude" | "emphasise";
export type RefineKind = "section" | "entry";

export type RefineResult =
  | { ok: true; document: CvDocument; changes: string[] }
  | { ok: false; error: string };

type RowLocation = {
  sectionIndex: number;
  entryIndex: number;
  projectIndex?: number;
};

function findRow(document: CvDocument, id: string): RowLocation | null {
  for (let sectionIndex = 0; sectionIndex < document.sections.length; sectionIndex += 1) {
    const section = document.sections[sectionIndex];
    if (section.kind !== "entries") continue;
    for (let entryIndex = 0; entryIndex < section.entries.length; entryIndex += 1) {
      const entry = section.entries[entryIndex];
      if (entry.id === id) return { sectionIndex, entryIndex };
      const projectIndex = (entry.projects ?? []).findIndex((project) => project.id === id);
      if (projectIndex >= 0) return { sectionIndex, entryIndex, projectIndex };
    }
  }
  return null;
}

/**
 * Apply one post-generation control to a structured CV. Deterministic on
 * purpose: pin, exclude and emphasise are user decisions, not model calls.
 * Returns "ok" with an empty change list when the action was already true
 * (pinning a pinned row, moving the first row to the top), so the caller can
 * avoid saving a duplicate version.
 */
export function refineDocument(
  source: CvDocument,
  action: RefineAction,
  kind: RefineKind,
  id: string,
): RefineResult {
  const document = structuredClone(source);
  document.pins = document.pins ?? { sectionIds: [], entryIds: [] };
  const pins = document.pins;
  const changes: string[] = [];

  if (kind === "section") {
    const index = document.sections.findIndex((section) => section.id === id);
    if (index < 0) return { ok: false, error: "That section is not on this CV." };
    const section = document.sections[index];
    const label = section.title;

    if (action === "exclude") {
      const removedIds = new Set<string>();
      if (section.kind === "entries") {
        for (const entry of section.entries) {
          removedIds.add(entry.id);
          for (const project of entry.projects ?? []) removedIds.add(project.id);
        }
      }
      document.sections.splice(index, 1);
      pins.sectionIds = pins.sectionIds.filter((item) => item !== id);
      pins.entryIds = pins.entryIds.filter((item) => !removedIds.has(item));
      changes.push(`Removed the “${label}” section.`);
    } else if (action === "pin") {
      if (!pins.sectionIds.includes(id)) {
        pins.sectionIds.push(id);
        changes.push(`Pinned “${label}” so future edits keep it.`);
      }
    } else if (action === "unpin") {
      if (pins.sectionIds.includes(id)) {
        pins.sectionIds = pins.sectionIds.filter((item) => item !== id);
        changes.push(`Unpinned “${label}”.`);
      }
    } else if (index > 0) {
      document.sections.splice(index, 1);
      document.sections.unshift(section);
      changes.push(`Moved “${label}” to the top.`);
    }

    return { ok: true, document, changes };
  }

  const location = findRow(document, id);
  if (!location) return { ok: false, error: "That row is not on this CV." };
  const section = document.sections[location.sectionIndex];
  if (section.kind !== "entries") return { ok: false, error: "That row is not on this CV." };
  const entry = section.entries[location.entryIndex];
  const projectIndex = location.projectIndex;
  const target = projectIndex !== undefined ? entry.projects?.[projectIndex] : entry;
  const label = target?.heading || entry.heading;

  if (action === "exclude") {
    const removedIds = new Set<string>([id]);
    if (projectIndex !== undefined) {
      entry.projects = (entry.projects ?? []).filter((_, index) => index !== projectIndex);
    } else {
      for (const project of entry.projects ?? []) removedIds.add(project.id);
      section.entries.splice(location.entryIndex, 1);
    }
    pins.entryIds = pins.entryIds.filter((item) => !removedIds.has(item));
    changes.push(`Removed “${label}”.`);
    if (!section.entries.length) {
      document.sections.splice(location.sectionIndex, 1);
      pins.sectionIds = pins.sectionIds.filter((item) => item !== section.id);
      changes.push(`Removed the empty “${section.title}” section.`);
    }
  } else if (action === "pin") {
    if (!pins.entryIds.includes(id)) {
      pins.entryIds.push(id);
      changes.push(`Pinned “${label}” so future edits keep it.`);
    }
  } else if (action === "unpin") {
    if (pins.entryIds.includes(id)) {
      pins.entryIds = pins.entryIds.filter((item) => item !== id);
      changes.push(`Unpinned “${label}”.`);
    }
  } else if (projectIndex !== undefined && projectIndex > 0) {
    const projects = entry.projects ?? [];
    const [moved] = projects.splice(projectIndex, 1);
    entry.projects = [moved, ...projects];
    changes.push(`Moved “${label}” to the top of ${entry.heading}.`);
  } else if (projectIndex === undefined && location.entryIndex > 0) {
    const [moved] = section.entries.splice(location.entryIndex, 1);
    section.entries = [moved, ...section.entries];
    changes.push(`Moved “${label}” to the top of ${section.title}.`);
  }

  return { ok: true, document, changes };
}
