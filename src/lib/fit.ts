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
 * early.
 */
export const MAX_TRIM_PASSES = 3;

export type FitOutcome = {
  document: CvDocument;
  compiled: CompileResult;
  /** What the trim passes removed, for the user. Empty when nothing was cut. */
  trimChanges: string[];
  /** Truthfulness warnings raised by the trim passes themselves. */
  trimWarnings: string[];
  passes: number;
};

/** Rough detection for edits whose whole point is page fit. */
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

function trimInstruction(pageTarget: number, pageCount: number): string {
  return [
    `Cut this CV down so it fits on ${pageTarget} page${pageTarget === 1 ? "" : "s"}.`,
    `It currently compiles to ${pageCount} page${pageCount === 1 ? "" : "s"}, so remove more.`,
    `Drop whole sections, entries, nested projects, and bullets that least support this`,
    `application, weakest first. Do not shrink wording, spacing, or margins to fake it,`,
    `and do not invent, merge, or pad facts. Keep only the strongest, most relevant evidence.`,
  ].join(" ");
}

/**
 * Compiles a CV and, when asked, keeps cutting it until it fits the page target.
 *
 * The model cannot see the PDF, so a single generation is a guess. This loop is
 * the feedback the model is missing: compile, measure, and if the result is over
 * target, hand the real page count back and cut again. Cuts run through
 * `editCv`, so identity fields stay pinned and every removal is checked against
 * the memory — trimming can only remove, never invent.
 */
export async function fitToTarget(options: {
  user: UserRow;
  profile: ProfileData;
  document: CvDocument;
  pageTarget: number;
  /** False compiles once and returns, e.g. for edits unrelated to length. */
  enforceTarget: boolean;
}): Promise<FitOutcome> {
  let document = options.document;
  const trimChanges: string[] = [];
  const trimWarnings: string[] = [];
  let compiled = await compileCv(renderBody(document));
  let passes = 0;

  while (
    options.enforceTarget &&
    compiled.pageCount > options.pageTarget &&
    passes < MAX_TRIM_PASSES
  ) {
    const edited = await editCv({
      user: options.user,
      profile: options.profile,
      document,
      instruction: trimInstruction(options.pageTarget, compiled.pageCount),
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

  return { document, compiled, trimChanges, trimWarnings, passes };
}
