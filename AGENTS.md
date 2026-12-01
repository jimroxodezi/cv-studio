# AGENTS.md — CV Studio

A self-hosted, invite-only web app that turns a messy career dump into truthful,
ATS-readable CVs and cover letters. Next.js + Postgres, LaTeX compiled server-side.

## Commands

```bash
npm run dev              # local dev (needs DATABASE_URL; use the compose db)
npm run typecheck        # tsc --noEmit
npm run lint             # eslint
npm run build            # production build; Docker runs this too
npm run db:generate      # drizzle-kit: schema change -> new SQL migration
npm run db:migrate       # apply drizzle/*.sql (also runs on container start)
npm run smoke:latex      # compile a sample CV to /tmp
npm run smoke:letter     # compile a sample cover letter to /tmp
docker compose up -d --build   # deploy on 127.0.0.1:3000
```

`DATABASE_URL` for host commands: `postgres://cv:cv@127.0.0.1:5434/cv`.
The app container reaches Postgres at `db:5432`; both ports are loopback-only.

## The one rule

**The career memory is the only source of facts.** Models may select, reorder,
merge, reword, and cut. They may not invent employers, titles, dates, numbers,
tools, credentials, scope, or seniority. Anything the memory cannot support is a
gap, not a sentence. This is enforced in three places, and changes must keep all
three intact:

1. Prompts (`src/lib/ai/prompts.ts`) — the writing briefs.
2. `src/lib/truthfulness.ts` — number claims (digits *and* spelled-out scope such
   as "three programs"), the `doNotClaim` list, and the slop-phrase list.
3. Snapshot before destructive writes (`src/lib/snapshots.ts`).

Warnings are advisory, never blocking: the user decides what to send.

## Layout

```
src/app/                 routes; (app)/ is the signed-in shell
src/app/api/             profile, variants, jobs, documents, cover-letter
src/lib/profile.ts       zod schema for the memory; normalizeProfileData migrates old JSON
src/lib/base-cv.ts       ensure the one canonical base CV; import reset; re-exports page target
src/lib/page-target.ts   infer 1/2 pages from the memory's years of evidence
src/lib/ai/curate.ts     base/angle drafting from a scoped memory, with high-signal caps
src/lib/cv-document.ts   profile + tailored result (optional angle prior) -> CvDocument
src/lib/cv-edit.ts       CvDocument + model edit -> merged CvDocument (pins identity and user pins)
src/lib/cv-refine.ts     deterministic pin / exclude / emphasise controls on a CvDocument
src/lib/document-source.ts rebuild the editable CvDocument behind a compiled PDF
src/lib/latex/render.ts  CV -> LaTeX body
src/lib/latex/letter.ts  cover letter -> LaTeX body
src/lib/latex/compile.ts pdflatex in a temp dir; preamble.tex or letter-preamble.tex
src/lib/ai/              provider client, prompts, import, tailor, cover letter
src/lib/snapshots.ts     snapshot, prune, restore, repoint variants
src/lib/documents.ts     create a document row: upload the PDF, then insert
src/lib/r2.ts            R2 put/get/delete for PDFs; keys live in documents.pdf_key
latex/vendor/            style files and the CV typeface for the pruned image
drizzle/                 migrations; the container applies them on start
```

## Invariants worth remembering

- **Layout fixes belong in `latex/preamble.tex`**, never in generated body text.
  `\cvsection` paces sections at a fixed distance; it must not add stretchy glue,
  or the CV grows huge gaps between sections.
- **`latex/preamble.tex` is a copy of `../cv/template/preamble.tex`.** Change the
  workspace first, then copy here and rebuild.
- **The production image ships Latin Modern plus the vendored Source Sans Pro** and a
  pruned TeX tree: Latin Modern Roman sets body copy and entry titles, Source Sans Pro
  sets the name, section titles, labels and footer. Do not add packages or fonts
  without vendoring them in `latex/vendor` (for a Type1 face: `.tfm`, `.vf`, `.pfb`,
  `.enc`, and a map line) and updating the Dockerfile keep-list.
  `letter-preamble.tex` documents why the class base size must stay 10pt.
- **Body copy is justified, with hyphenation off.** The right edge of every bullet
  must be flush; a ragged right edge is a design regression, and hyphenated words
  turn into garbage ATS keywords. Widen `\emergencystretch` before allowing
  hyphenation.
- **Page breaks are `\cvneedspace`'s job.** A section heading must never sit at the
  foot of a page, and an entry must never break between its title and its first
  bullet. Keep the fixed room in `\cvsectionroom` / `\cventryroom` ahead of the
  heading, and never put `\newpage` in generated content.
- **PDF bytes live in R2, never in Postgres.** `documents.pdf_key` points at an
  object in a private bucket; `documents.latex` and `documents.ats_text` stay in
  the database. New documents go through `createDocument` (upload first, insert
  second, clean up on failure); a rebuild writes a fresh object and deletes the
  old one; deleting a job must remove its objects after the row cascade. A
  `pg_dump` is therefore not a full backup — the bucket needs its own copy.
- **A generated CV is edited by prompt or by structured controls, never by editing
  LaTeX by hand.** Each build stores its structured source in
  `documents.meta.document`. A prompt edit runs through `applyCvEdit`, which pins every
  entry's heading, employer, location and dates from that source, refuses ids and skill
  items the memory does not contain, re-runs the number checks, and saves a new
  version. `cv-refine.ts` applies pin / exclude / emphasise deterministically and
  recompiles. Pins live in `CvDocument.pins`; `applyCvEdit` restores a pinned section
  or row the model tried to drop. Never let an edit add a fact.
- **The application owns the page target; a saved angle never filters the memory.**
  `jobs.page_target` is the ceiling for that posting, and `suggestPageTarget` only
  seeds the form. A variant (angle) is an optional soft prior: the prompt may use any
  row in the memory when the posting calls for it, and `buildTailoredDocument` must
  never filter entries by `variant.entryIds`. The old hard-filter behaviour hid
  relevant evidence.
- **A prompt edit is one model call plus one compile, with at most one trim pass
  when the instruction explicitly mentions pages or length.** It must never trigger
  the four-pass loop: chaining model calls is what made edits feel endless. The trim
  pass is skipped if the first call already took more than 45s. The build and tailor
  flows may auto-fit more, but `fitToTarget` has a wall-clock budget (`maxTotalMs`),
  and the provider has its own timeout (`LLM_TIMEOUT_MS`, default 60s). A failed
  provider key returns immediately with a Settings instruction, not a spinner. A
  prompt edit may pull a missing section or row from the career memory, but the merge
  still refuses anything the memory does not contain.
- **Exactly one canonical base CV per user.** `variants.is_base` plus the partial
  unique index enforces it; `ensureBaseVariant` creates or repairs it lazily. A full
  import resets it to the new memory. The base is permanent (`DELETE` refuses it) and
  the bulk angle delete must exclude it.
- **Base and angle builds are curated, not dumped.** `curateBaseCv` receives only the
  variant's selected sections/rows (`scopeProfileForVariant`), not the full memory, and
  writes a general-CV draft. Deterministic caps keep it high-signal: 4 bullets per role,
  2 per project-section row, 1 per nested product, at most two nested products, and 5
  skill lines of 8 items. Tailoring is different: it deliberately sees the full memory
  with the angle as a soft prior.
- **Reserve implementation detail for the interview.** The base and tailoring briefs
  keep outcomes, scope, and the one technical decision that mattered. Library choices,
  file/test/migration/ADR counts, internal process, and step-by-step procedure are
  omitted unless the number proves scale or impact. Never derive a duration or total
  from dates; the truthfulness check now covers decimals.
- **Every new document kind** needs: a preamble (or reuse one), a renderer, storage
  in `documents` with a distinct `kind`, a filter wherever documents are listed, and
  a decision on whether it stores an editable source for prompt edits (CVs use
  `meta.document`; cover letters use `meta.letter`).
- **The UI theme is explicit, never system-driven.** It comes from the `cv-theme`
  cookie read in the root layout; no cookie means light, and nothing reads
  `prefers-color-scheme`. The toggle writes the cookie and flips the `.dark` class.
  Dark styling is a set of token overrides in `globals.css`, so new components should
  use the existing stone/white utilities rather than hardcoded colours.
- **Check every page at 390px.** Below `md` the rail is replaced by the sticky header
  and a horizontal nav; new pages must not introduce horizontal scroll, and iframes,
  tables and action bars need a mobile size.
- **Section and entry ids are user data.** When the memory changes shape, run
  `repointVariants` so angles and the base never point at ids that no longer exist.
  Group ids count too: `sectionEntryIds` is the source of truth, not entries alone.

## Deploying

Two supported homes: the host (Docker Compose, bound to `127.0.0.1:3000`) and a
cloud free tier (Render + Neon). `render.yaml` is the cloud blueprint; the README
section "Move it to Render + Neon" covers the Neon dump/restore, the blocked
SMTP ports on free Render, and why no HTTP health check is configured.

The host does not expose the app to the network by default; remote access is a
deployment decision for the operator (Render, or their own reverse proxy). After
`docker compose up -d --build`, check:

```bash
curl -s localhost:3000/api/health
```
