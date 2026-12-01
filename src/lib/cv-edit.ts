import { z } from "zod";
import {
  entrySchema,
  groupSchema,
  identitySchema,
  type ProfileData,
  type ProfileEntry,
} from "@/lib/profile";
import type { CvDocument, CvSection } from "@/lib/latex/render";

/**
 * The editable source of a compiled CV.
 *
 * Every build stores this in documents.meta.document, so a later edit starts
 * from exactly what was rendered rather than from the variant or the model's
 * last answer. Documents built before this existed have no stored source and
 * are rebuilt from their job or variant once, then edited.
 */

/** A render-time entry with the nested projects the renderer prints under it. */
const cvEntrySchema = entrySchema.extend({
  projects: z.array(entrySchema).max(20).default([]),
});

const cvPinsSchema = z.object({
  sectionIds: z.array(z.string().min(1).max(80)).max(30).default([]),
  entryIds: z.array(z.string().min(1).max(120)).max(400).default([]),
});

export const cvDocumentSchema = z.object({
  identity: identitySchema,
  summary: z.string().max(2000).default(""),
  headline: z.string().max(240).optional(),
  pins: cvPinsSchema.optional(),
  sections: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({
          id: z.string().min(1).max(80),
          title: z.string().min(1).max(80),
          kind: z.literal("entries"),
          entries: z.array(cvEntrySchema).max(40),
        }),
        z.object({
          id: z.string().min(1).max(80),
          title: z.string().min(1).max(80),
          kind: z.literal("groups"),
          groups: z.array(groupSchema).max(20),
        }),
        z.object({
          id: z.string().min(1).max(80),
          title: z.string().min(1).max(80),
          kind: z.literal("text"),
          text: z.string().max(4000),
        }),
      ]),
    )
    .max(30),
});

export function storedCvDocument(meta: unknown): CvDocument | null {
  if (!meta || typeof meta !== "object") return null;
  const candidate = (meta as { document?: unknown }).document;
  if (!candidate) return null;
  const parsed = cvDocumentSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * What the model is allowed to return when editing. It is deliberately
 * narrower than a CvDocument: entry identity (heading, employer, dates,
 * location) is not the model's to change, so it only names the entry and its
 * new bullets. The merge below pins everything else from the source.
 */
export const cvEditSchema = z.object({
  summary: z.string().max(2000).default(""),
  sections: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        title: z.string().max(80).default(""),
        entries: z
          .array(
            z.object({
              id: z.string().min(1).max(120),
              bullets: z.array(z.string().max(1200)).max(20).default([]),
              // Nested projects (work done under this employer). Omitted means
              // "leave them as they are"; present (even empty) is authoritative.
              projects: z
                .array(
                  z.object({
                    id: z.string().min(1).max(120),
                    bullets: z.array(z.string().max(1200)).max(20).default([]),
                  }),
                )
                .max(20)
                .optional(),
            }),
          )
          .max(40)
          .default([]),
        groups: z
          .array(
            z.object({
              label: z.string().min(1).max(80),
              items: z.array(z.string().min(1).max(120)).max(40).default([]),
            }),
          )
          .max(20)
          .default([]),
        text: z.string().max(4000).default(""),
      }),
    )
    .max(30),
  changes: z.array(z.string().max(300)).max(12).default([]),
  notes: z.string().max(2000).default(""),
  /** Present when the request asked for something the memory cannot support. */
  missingFacts: z.array(z.string().max(300)).max(10).default([]),
});

export type CvEdit = z.infer<typeof cvEditSchema>;

export type MergeResult = {
  document: CvDocument;
  /** Sentences for the user: anything the model asked for but we refused. */
  notes: string[];
  /** Items the model tried to add that the memory does not contain. */
  droppedItems: string[];
  /** Section labels, row ids and items the merge refused. */
  refused: string[];
  /** True when the merged document differs from the source. */
  changed: boolean;
};

function bulletTexts(values: string[]): string[] {
  return values
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 20);
}

/** Folds the model's project edits into the source projects. Identity fields
 * (heading, employer, dates) stay pinned; only bullets may change, and a
 * project the model omitted is dropped. */
function mergeProjects(
  source: ProfileEntry[],
  incoming: Array<{ id: string; bullets: string[] }>,
): ProfileEntry[] {
  const byId = new Map(source.map((project) => [project.id, project]));
  const merged: ProfileEntry[] = [];
  for (const candidate of incoming) {
    const project = byId.get(candidate.id);
    if (!project) continue;
    const bullets = bulletTexts(candidate.bullets).map((text, index) => ({
      id: `${project.id}-e${index + 1}`,
      text,
    }));
    merged.push({ ...project, bullets });
  }
  return merged;
}

/** Everything a reader can see, with regenerated bullet ids left out. */
function textSignature(document: CvDocument): string {
  return JSON.stringify({
    summary: document.summary,
    sections: document.sections.map((section) => {
      if (section.kind === "entries") {
        return {
          id: section.id,
          title: section.title,
          kind: section.kind,
          entries: section.entries.map((entry) => ({
            id: entry.id,
            bullets: entry.bullets.map((bullet) => bullet.text),
            projects: (entry.projects ?? []).map((project) => ({
              id: project.id,
              bullets: project.bullets.map((bullet) => bullet.text),
            })),
          })),
        };
      }
      if (section.kind === "groups") {
        return {
          id: section.id,
          title: section.title,
          kind: section.kind,
          groups: section.groups.map((group) => ({ label: group.label, items: group.items })),
        };
      }
      return { id: section.id, title: section.title, kind: section.kind, text: section.text };
    }),
  });
}

/**
 * Folds the model's edit into the source document. Sections and entries the
 * model dropped are dropped here too (that is how "remove the oldest role"
 * works); anything it invented is discarded, because every kept entry is
 * looked up by id and copied from the memory.
 *
 * When `allowAdditions` is true (prompt edits), a section or row that exists
 * in the career memory but is missing from this CV may be pulled in. Automatic
 * trim passes leave it false, so a trim cannot re-add what it just cut.
 */
export function applyCvEdit(
  source: CvDocument,
  edit: CvEdit,
  profile: ProfileData,
  options: { allowAdditions?: boolean } = {},
): MergeResult {
  const allowAdditions = options.allowAdditions === true;
  const sourceSections = new Map(source.sections.map((section) => [section.id, section]));
  const profileSections = new Map(profile.sections.map((section) => [section.id, section]));
  const memoryEntries = new Map<string, { sectionId: string; entry: ProfileEntry }>();
  for (const section of profile.sections) {
    if (section.kind !== "entries") continue;
    for (const entry of section.entries) {
      memoryEntries.set(entry.id, { sectionId: section.id, entry });
    }
  }

  // Items already on the CV are accepted even if a tailored draft reworded
  // them; anything new must exist in the memory to survive the edit.
  const memoryItems = new Set(
    [
      ...profile.sections.flatMap((section) => section.groups.flatMap((group) => group.items)),
      ...source.sections.flatMap((section) =>
        section.kind === "groups" ? section.groups.flatMap((group) => group.items) : [],
      ),
    ].map((item) => item.toLowerCase()),
  );
  const notes: string[] = [];
  const ignoredSections: Array<{ label: string; inMemory: boolean }> = [];
  const ignoredEntries: Array<{ id: string; inMemory: boolean }> = [];
  const unknownItems = new Set<string>();
  const addedSections: string[] = [];
  let addedEntries = 0;
  const sections: CvSection[] = [];

  for (const incoming of edit.sections) {
    const sourceBase = sourceSections.get(incoming.id);
    const memoryBase = profileSections.get(incoming.id);
    const base = sourceBase ?? (allowAdditions ? memoryBase : undefined);
    if (!base) {
      ignoredSections.push({
        label: incoming.title.trim() || incoming.id,
        inMemory: Boolean(memoryBase),
      });
      continue;
    }

    const isNewSection = !sourceBase;
    const title = incoming.title.trim().slice(0, 80) || base.title;

    if (base.kind === "entries") {
      const byId = new Map(base.entries.map((entry) => [entry.id, entry]));
      const candidates = incoming.entries.length
        ? incoming.entries
        : isNewSection
          ? base.entries.map((entry) => ({ id: entry.id, bullets: [] as string[], projects: undefined }))
          : [];

      const entries = candidates.flatMap((candidate) => {
        let entry = byId.get(candidate.id);
        let fromMemory = false;
        if (!entry && allowAdditions) {
          const memory = memoryEntries.get(candidate.id);
          if (memory && memory.sectionId === base.id) {
            entry = memory.entry;
            fromMemory = true;
          }
        }
        if (!entry) {
          ignoredEntries.push({ id: candidate.id, inMemory: memoryEntries.has(candidate.id) });
          return [];
        }
        if (fromMemory) addedEntries += 1;

        const bullets = candidate.bullets.length
          ? bulletTexts(candidate.bullets).map((text, index) => ({
              id: `${entry.id}-e${index + 1}`,
              text,
            }))
          : // A row pulled in from memory keeps its original evidence unless
            // the model supplied a replacement.
            fromMemory || isNewSection
            ? entry.bullets.map((bullet) => ({ ...bullet }))
            : [];

        // Omitted projects are pinned as-is; a present (even empty) list is
        // authoritative, which is how a length edit drops or thins projects.
        const entryProjects = "projects" in entry ? entry.projects ?? [] : [];
        const projects =
          candidate.projects == null
            ? entryProjects
            : mergeProjects(entryProjects, candidate.projects);
        return [{ ...entry, bullets, projects }];
      });

      if (isNewSection) addedSections.push(title);
      sections.push({ id: base.id, title, kind: "entries", entries });
      continue;
    }

    if (base.kind === "groups") {
      const incomingGroups = incoming.groups.length
        ? incoming.groups
        : isNewSection
          ? base.groups.map((group) => ({ label: group.label, items: group.items }))
          : [];
      const groups = incomingGroups
        .map((group, index) => ({
          id: `${base.id}-g${index + 1}`,
          label: group.label.trim().slice(0, 80) || `Group ${index + 1}`,
          items: group.items
            .map((item) => item.trim())
            .filter((item) => {
              if (!item) return false;
              // A skill line may be regrouped and relabelled, never extended
              // with a tool the memory does not contain.
              if (memoryItems.has(item.toLowerCase())) return true;
              unknownItems.add(item);
              return false;
            })
            .slice(0, 40),
        }))
        .filter((group) => group.items.length);
      if (isNewSection) addedSections.push(title);
      sections.push({ id: base.id, title, kind: "groups", groups });
      continue;
    }

    const text = incoming.text.trim().slice(0, 4000) || (isNewSection ? base.text : "");
    if (isNewSection) addedSections.push(title);
    sections.push({ id: base.id, title, kind: "text", text });
  }

  // Pins are a hard constraint on AI edits: if the model drops a pinned
  // section or row, put the original back. Pin means "keep", not "freeze":
  // bullets that are still present keep the model's wording.
  const pins = source.pins ?? { sectionIds: [], entryIds: [] };
  let restoredPins = 0;

  for (const sectionId of pins.sectionIds) {
    if (sections.some((section) => section.id === sectionId)) continue;
    const original = sourceSections.get(sectionId);
    if (!original) continue;
    const sourceIndex = source.sections.findIndex((section) => section.id === sectionId);
    sections.splice(
      Math.min(sourceIndex >= 0 ? sourceIndex : sections.length, sections.length),
      0,
      structuredClone(original),
    );
    restoredPins += 1;
  }

  for (const entryId of pins.entryIds) {
    const sourceSection = source.sections.find(
      (section) =>
        section.kind === "entries" &&
        (section.entries.some((entry) => entry.id === entryId) ||
          section.entries.some((entry) => entry.projects?.some((project) => project.id === entryId))),
    );
    if (!sourceSection || sourceSection.kind !== "entries") continue;

    let targetSection = sections.find((section) => section.id === sourceSection.id);
    // If the edit dropped the whole section, the pin still wins: restore the
    // section from the source so the pinned row is never lost. A user who
    // deliberately removed a section did so through a refine action, which
    // also removes the pins inside it.
    if (!targetSection || targetSection.kind !== "entries") {
      const original = sourceSections.get(sourceSection.id);
      if (!original || original.kind !== "entries") continue;
      const sourceIndex = source.sections.findIndex((section) => section.id === sourceSection.id);
      targetSection = structuredClone(original);
      sections.splice(Math.min(sourceIndex >= 0 ? sourceIndex : sections.length, sections.length), 0, targetSection);
      restoredPins += 1;
      continue;
    }

    const direct = sourceSection.entries.find((entry) => entry.id === entryId);
    if (direct) {
      if (!targetSection.entries.some((entry) => entry.id === entryId)) {
        const sourceIndex = sourceSection.entries.findIndex((entry) => entry.id === entryId);
        targetSection.entries.splice(
          Math.min(sourceIndex, targetSection.entries.length),
          0,
          structuredClone(direct),
        );
        restoredPins += 1;
      }
      continue;
    }

    const parent = sourceSection.entries.find((entry) =>
      entry.projects?.some((project) => project.id === entryId),
    );
    const project = parent?.projects?.find((item) => item.id === entryId);
    if (!parent || !project) continue;
    let targetParent = targetSection.entries.find((entry) => entry.id === parent.id);
    if (!targetParent) {
      const sourceIndex = sourceSection.entries.findIndex((entry) => entry.id === parent.id);
      targetParent = structuredClone(parent);
      targetSection.entries.splice(
        Math.min(sourceIndex >= 0 ? sourceIndex : targetSection.entries.length, targetSection.entries.length),
        0,
        targetParent,
      );
      restoredPins += 1;
      continue;
    }
    const projects = targetParent.projects ?? [];
    if (projects.some((item) => item.id === entryId)) continue;
    const sourceIndex = (parent.projects ?? []).findIndex((item) => item.id === entryId);
    projects.splice(Math.min(sourceIndex, projects.length), 0, structuredClone(project));
    targetParent.projects = projects;
    restoredPins += 1;
  }

  if (restoredPins) {
    notes.push(
      `Kept ${restoredPins} pinned item${restoredPins === 1 ? "" : "s"} the edit tried to remove.`,
    );
  }

  const document: CvDocument = {
    ...source,
    summary: edit.summary.trim().slice(0, 2000),
    sections,
  };

  const changed = textSignature(document) !== textSignature(source);

  if (!sections.length && !document.summary) {
    notes.push("That edit would have removed every section, so the CV was left as it was.");
    return {
      document: source,
      notes,
      droppedItems: [...unknownItems],
      refused: [
        ...ignoredSections.map((item) => item.label),
        ...ignoredEntries.map((item) => item.id),
        ...unknownItems,
      ],
      changed: false,
    };
  }

  if (addedSections.length) {
    notes.push(
      addedSections.length === 1
        ? `Added the “${addedSections[0]}” section from your career memory.`
        : `Added ${addedSections.length} sections from your career memory: ${addedSections.slice(0, 3).join(", ")}.`,
    );
  }
  if (addedEntries) {
    notes.push(
      `Added ${addedEntries} row${addedEntries === 1 ? "" : "s"} from your career memory.`,
    );
  }
  if (ignoredSections.length) {
    const inMemory = ignoredSections.filter((item) => item.inMemory).map((item) => item.label);
    const missing = ignoredSections.filter((item) => !item.inMemory).map((item) => item.label);
    if (inMemory.length) {
      notes.push(
        `Left off ${inMemory.map((label) => `“${label}”`).join(", ")}: in your memory, but not on this CV.`,
      );
    }
    if (missing.length) {
      notes.push(
        `Left off ${missing.map((label) => `“${label}”`).join(", ")}: your career memory does not contain it.`,
      );
    }
  }
  if (ignoredEntries.length) {
    const inMemory = ignoredEntries.filter((item) => item.inMemory).map((item) => item.id);
    const missing = ignoredEntries.filter((item) => !item.inMemory).map((item) => item.id);
    if (inMemory.length) {
      notes.push(
        `Left off ${inMemory.length} row${inMemory.length === 1 ? "" : "s"} that ${inMemory.length === 1 ? "is" : "are"} in your memory but not on this CV.`,
      );
    }
    if (missing.length) {
      notes.push(
        `Left off ${missing.length} row${missing.length === 1 ? "" : "s"} your career memory does not contain: ${missing.slice(0, 4).join(", ")}.`,
      );
    }
  }
  if (unknownItems.size) {
    notes.push(
      `Dropped ${unknownItems.size === 1 ? "an item" : `${unknownItems.size} items`} that is not in your career memory: ${[...unknownItems]
        .slice(0, 4)
        .join(", ")}.`,
    );
  }
  if (edit.missingFacts.length) {
    notes.push(`Not on the CV because the memory cannot support it: ${edit.missingFacts.join("; ")}.`);
  }
  if (edit.notes.trim()) notes.push(edit.notes.trim().slice(0, 2000));

  return {
    document,
    notes,
    droppedItems: [...unknownItems],
    refused: [
      ...ignoredSections.map((item) => item.label),
      ...ignoredEntries.map((item) => item.id),
      ...unknownItems,
    ],
    changed,
  };
}

/** Every string the edit produced, for the truthfulness checks. */
export function editedTexts(document: CvDocument): string[] {
  const texts: string[] = [document.summary];
  for (const section of document.sections) {
    if (section.kind === "entries") {
      for (const entry of section.entries) {
        for (const bullet of entry.bullets) texts.push(bullet.text);
        for (const project of entry.projects ?? []) {
          for (const bullet of project.bullets) texts.push(bullet.text);
        }
      }
    } else if (section.kind === "groups") {
      for (const group of section.groups) texts.push(group.label, ...group.items);
    } else {
      texts.push(section.text);
    }
  }
  return texts.filter(Boolean);
}
