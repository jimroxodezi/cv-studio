import type { ProfileData } from "@/lib/profile";

/**
 * Years of history the memory can prove. Dates are free text ("Jan 2015",
 * "2015", "2015-2018"), so read the first four-digit year in each field. This is
 * only used to suggest a page target; it never changes a fact on the CV.
 */
export function experienceYears(profile: ProfileData): number {
  const years: number[] = [];
  for (const section of profile.sections) {
    if (section.kind !== "entries") continue;
    for (const entry of section.entries) {
      for (const value of [entry.start, entry.end]) {
        const match = value.match(/\b(19|20)\d{2}\b/);
        if (match) years.push(Number(match[0]));
      }
    }
  }
  if (!years.length) return 0;
  return Math.max(0, new Date().getFullYear() - Math.min(...years));
}

/**
 * One page is the right ceiling for a short career; around a decade of evidence
 * usually needs two. The user can always override this per application.
 */
export function suggestPageTarget(profile: ProfileData): 1 | 2 {
  const years = experienceYears(profile);
  if (years > 0) return years >= 10 ? 2 : 1;
  const entries = profile.sections.reduce(
    (total, section) => total + (section.kind === "entries" ? section.entries.length : 0),
    0,
  );
  return entries >= 8 ? 2 : 1;
}
