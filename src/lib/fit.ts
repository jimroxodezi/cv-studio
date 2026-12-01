import "server-only";
import type { UserRow } from "@/lib/db/schema";
import type { ProfileData } from "@/lib/profile";
import { renderBody, type CvDocument } from "@/lib/latex/render";
import { compileCv, type CompileResult } from "@/lib/latex/compile";
import { editCv } from "@/lib/ai/edit";

/**
 * How many extra "cut more" passes a single build may take before we accept the
 * page count we have. A CV that started at four pages and targets two should
 * never need more than this; it exists to bound cost and latency, not to stop
 * early. One pass is reserved for the bullet budget, which can be over even
 * when the page count already fits.
 */
export const MAX_TRIM_PASSES = 4;

/**
 * A last page under about a fifth of a page is an accidental spill rather than
 * a deliberate second page. Do not raise this to a third of a page: a 16-line
 * second page can be a legitimate, balanced two-page CV, and trimming it to one
 * page would throw away real evidence. The page-count ceiling and the bullet /
 * group budgets are what catch a three-page draft.
 */
export const ORPHAN_MAX_LINES = 12;

/** Rough detection for instructions whose target is page length. */
export function isLengthInstruction(instruction: string): boolean {
  const text = instruction.toLowerCase();
  return (
    /\bpages?\b/.test(text) ||
    /\bfit\b/.test(text) ||
    /\bshort(er|en)?\b/.test(text) ||
    /\blength\b/.test(text) ||
    /\btight(er|en)?\b/.test(text) ||
    /\btrim\b/.test(text) ||
    /\bcut down\b/.test(text) ||
    /\bshrink\b/.test(text) ||
    /\bcondense\b/.test(text) ||
    /\bconcise\b/.test(text) ||
    /\bcompact\b/.test(text) ||
    /\bdense\b/.test(text) ||
    /\bsqueeze\b/.test(text)
  );
}

/**
 * Achievement bullets a target can carry before the CV starts reading as a
 * list of duties. Derived from the usual 3–4 per recent role, 2–3 for older
 * roles, and two to four roles per page.
 */
export function bulletBudget(pageTarget: number): number {
  return pageTarget >= 2 ? 24 : 14;
}

/**
 * Rows a target can show without turning into a wall of one-line entries.
 * Slightly looser than the writing brief's suggestion so the fit loop removes
 * only clear overruns, not a deliberately full page.
 */
export function entryBudget(pageTarget: number): number {
  return pageTarget >= 2 ? 12 : 7;
}

/** Grouped lists (skills, languages) print one line each. */
export function groupBudget(pageTarget: number): number {
  return pageTarget >= 2 ? 5 : 4;
}

export type FitOutcome = {
  document: CvDocument;
  compiled: CompileResult;
  /** What the trim passes removed, for the user. Empty when nothing was cut. */
  trimChanges: string[];
  /** Truthfulness warnings raised by the trim passes themselves. */
  trimWarnings: string[];
  passes: number;
  /** Non-empty lines on the final page. */
  lastPageLines: number;
  /** Bullets the final document carries. */
  bulletCount: number;
  /** Top-level rows and nested projects in the final document. */
  entryCount: number;
};

function countEntries(document: CvDocument): number {
  let total = 0;
  for (const section of document.sections) {
    if (section.kind !== "entries") continue;
    for (const entry of section.entries) {
      total += 1;
      total += (entry.projects ?? []).length;
    }
  }
  return total;
}

function countLongBullets(document: CvDocument, maxWords: number): number {
  let total = 0;
  const check = (text: string) => {
    if (wordCount(text) > maxWords) total += 1;
  };
  for (const section of document.sections) {
    if (section.kind !== "entries") continue;
    for (const entry of section.entries) {
      entry.bullets.forEach((bullet) => check(bullet.text));
      for (const project of entry.projects ?? []) {
        project.bullets.forEach((bullet) => check(bullet.text));
      }
    }
  }
  return total;
}

function countGroups(document: CvDocument): number {
  let total = 0;
  for (const section of document.sections) {
    if (section.kind === "groups") total += section.groups.filter((group) => group.items.length).length;
  }
  return total;
}

function countBullets(document: CvDocument): number {
  let total = 0;
  for (const section of document.sections) {
    if (section.kind !== "entries") continue;
    for (const entry of section.entries) {
      total += entry.bullets.filter((bullet) => bullet.text.trim()).length;
      for (const project of entry.projects ?? []) {
        total += project.bullets.filter((bullet) => bullet.text.trim()).length;
      }
    }
  }
  return total;
}

type FitIssue = {
  kind: "pages" | "orphan" | "bullets" | "entries" | "groups" | "summary" | "length";
  line: string;
};

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function fitIssues(options: {
  pageTarget: number;
  pageCount: number;
  lastPageLines: number;
  bulletCount: number;
  entryCount: number;
  groupCount: number;
  summaryWords: number;
  longBullets: number;
}): FitIssue[] {
  const issues: FitIssue[] = [];

  if (options.pageCount > options.pageTarget) {
    issues.push({
      kind: "pages",
      line: `It compiles to ${options.pageCount} pages against a ${options.pageTarget}-page ceiling. Cut enough content to land on ${options.pageTarget}.`,
    });
  } else if (options.pageCount > 1 && options.lastPageLines <= ORPHAN_MAX_LINES) {
    const lines = options.lastPageLines;
    issues.push({
      kind: "orphan",
      line: `The last page carries only ${lines} line${lines === 1 ? "" : "s"}, under a fifth of a page. Remove roughly ${lines} line${lines === 1 ? "" : "s"} — the weakest bullets or one entry — so the CV ends on the previous page.`,
    });
  }

  const budget = bulletBudget(options.pageTarget);
  if (options.bulletCount > budget) {
    issues.push({
      kind: "bullets",
      line: `It carries ${options.bulletCount} achievement bullets; a ${options.pageTarget}-page CV should carry at most ${budget}. Remove the ${options.bulletCount - budget} weakest and keep the strongest per role.`,
    });
  }

  const rows = entryBudget(options.pageTarget);
  if (options.entryCount > rows) {
    issues.push({
      kind: "entries",
      line: `It prints ${options.entryCount} rows; a ${options.pageTarget}-page CV should show at most ${rows}. Drop the least relevant rows, keeping short rows only when they carry a credential or result the posting needs.`,
    });
  }

  const lists = groupBudget(options.pageTarget);
  if (options.groupCount > lists) {
    issues.push({
      kind: "groups",
      line: `It prints ${options.groupCount} grouped lists; a ${options.pageTarget}-page CV reads better with at most ${lists}. Merge or drop the least relevant lines, keeping only items the posting needs.`,
    });
  }

  if (options.summaryWords > 45) {
    issues.push({
      kind: "summary",
      line: `The summary runs to ${options.summaryWords} words. Cut it to one or two sentences and at most 40 words: it should position the candidate, not summarise the career.`,
    });
  }

  if (options.longBullets > 0) {
    issues.push({
      kind: "length",
      line: `${options.longBullets} bullet${options.longBullets === 1 ? "" : "s"} run past two printed lines. Tighten each to one idea and about 28 words, keeping its number and result.`,
    });
  }

  return issues;
}

function fitInstruction(issues: FitIssue[], pins?: CvDocument["pins"]): string {
  const lines = [
    "Revise this CV for length and signal. It is too long or too noisy for its target.",
    ...issues.map((issue) => issue.line),
    "Cut whole sections, entries, nested projects, and bullets that least support this application, weakest first.",
    "A bullet is weak when it restates a duty the job title implies, carries no result or scope, repeats evidence already on the page, or belongs to an older or less relevant role.",
    "Keep 3–4 bullets for the current or most relevant role, 2–3 for recent roles, and 1–2 for older ones.",
    "Do not shrink wording, spacing, or margins to fake the fit, and do not invent, merge, or pad facts.",
  ];

  if (pins?.sectionIds.length) {
    lines.push(`Keep these pinned sections: ${pins.sectionIds.join(", ")}.`);
  }
  if (pins?.entryIds.length) {
    lines.push(`Keep these pinned rows: ${pins.entryIds.join(", ")}.`);
  }
  if (pins?.sectionIds.length || pins?.entryIds.length) {
    lines.push("Cut unpinned content first; never remove a pinned item.");
  }

  return lines.join(" ");
}

/**
 * Compiles a CV and keeps cutting it until it fits the page target, carries a
 * sensible number of bullets, and does not leave a near-empty last page.
 *
 * The model cannot see the PDF, so a single generation is a guess. This loop is
 * the feedback the model is missing: compile, measure the real result, and hand
 * back the metrics that matter — pages, lines on the last page, bullet count —
 * then cut again. Cuts run through `editCv`, so identity fields stay pinned and
 * every removal is checked against the memory; trimming can only remove, never
 * invent.
 */
export async function fitToTarget(options: {
  user: UserRow;
  profile: ProfileData;
  document: CvDocument;
  pageTarget: number;
  /** False compiles once and returns, e.g. for a prompt edit. */
  enforceTarget: boolean;
  /** Hard wall-clock budget for automatic trimming, in milliseconds. */
  maxTotalMs?: number;
  /** Cap the passes for a prompt edit that explicitly asked about length. */
  maxPasses?: number;
}): Promise<FitOutcome> {
  let document = options.document;
  const trimChanges: string[] = [];
  const trimWarnings: string[] = [];
  let compiled = await compileCv(renderBody(document));
  let passes = 0;
  const startedAt = Date.now();
  const maxTotalMs = options.maxTotalMs ?? 180_000;
  const maxPasses = options.maxPasses ?? MAX_TRIM_PASSES;

  while (
    options.enforceTarget &&
    passes < maxPasses &&
    Date.now() - startedAt < maxTotalMs
  ) {
    const bulletCount = countBullets(document);
    const entryCount = countEntries(document);
    const groupCount = countGroups(document);
    const lastPageLines = compiled.pageLines[compiled.pageLines.length - 1] ?? 0;
    const issues = fitIssues({
      pageTarget: options.pageTarget,
      pageCount: compiled.pageCount,
      lastPageLines,
      bulletCount,
      entryCount,
      groupCount,
      summaryWords: wordCount(document.summary),
      longBullets: countLongBullets(document, 35),
    });

    if (!issues.length) break;

    const edited = await editCv({
      user: options.user,
      profile: options.profile,
      document,
      instruction: fitInstruction(issues, document.pins),
      pageCount: compiled.pageCount,
      pageTarget: options.pageTarget,
    });

    if (!edited.changed) break;

    document = edited.document;
    passes += 1;
    for (const change of edited.changes) {
      if (change && !trimChanges.includes(change)) trimChanges.push(change);
    }
    for (const warning of edited.warnings) {
      if (warning && !trimWarnings.includes(warning)) trimWarnings.push(warning);
    }
    compiled = await compileCv(renderBody(document));
  }

  if (options.enforceTarget && Date.now() - startedAt >= maxTotalMs) {
    trimWarnings.push(
      `Automatic fitting stopped after ${Math.round(maxTotalMs / 1000)} seconds to avoid an endless edit. Review the length before sending, or ask for a shorter version again.`,
    );
  }

  const lastPageLines = compiled.pageLines[compiled.pageLines.length - 1] ?? 0;
  const bulletCount = countBullets(document);
  const entryCount = countEntries(document);
  const groupCount = countGroups(document);

  if (
    options.enforceTarget &&
    compiled.pageCount > 1 &&
    compiled.pageCount <= options.pageTarget &&
    lastPageLines <= ORPHAN_MAX_LINES
  ) {
    trimWarnings.push(
      `This CV still ends with only ${lastPageLines} line${lastPageLines === 1 ? "" : "s"} on the last page. Cut a bullet or an entry so it closes on the previous page, or add enough evidence to fill the page.`,
    );
  }

  if (options.enforceTarget && bulletCount > bulletBudget(options.pageTarget)) {
    trimWarnings.push(
      `This CV still carries ${bulletCount} bullets; a ${options.pageTarget}-page target reads better at ${bulletBudget(options.pageTarget)} or fewer. Cut the weakest before sending.`,
    );
  }

  if (options.enforceTarget && entryCount > entryBudget(options.pageTarget)) {
    trimWarnings.push(
      `This CV still prints ${entryCount} rows; a ${options.pageTarget}-page target reads better at ${entryBudget(options.pageTarget)} or fewer. Drop the least relevant before sending.`,
    );
  }

  if (options.enforceTarget && groupCount > groupBudget(options.pageTarget)) {
    trimWarnings.push(
      `This CV still prints ${groupCount} grouped lists; a ${options.pageTarget}-page target reads better at ${groupBudget(options.pageTarget)} or fewer. Merge or drop the weakest line.`,
    );
  }

  const longBullets = countLongBullets(document, 35);
  if (options.enforceTarget && longBullets > 0) {
    trimWarnings.push(
      `${longBullets} bullet${longBullets === 1 ? "" : "s"} still run past two lines. Tighten them so each carries one idea.`,
    );
  }

  return {
    document,
    compiled,
    trimChanges,
    trimWarnings,
    passes,
    lastPageLines,
    bulletCount,
    entryCount,
  };
}
