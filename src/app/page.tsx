import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { ThemeToggle } from "@/components/theme-toggle";

export const dynamic = "force-dynamic";

const steps = [
  {
    n: "01",
    title: "Dump your career once",
    body: "Paste a CV, upload a PDF or DOCX, or write rough notes. The app turns it into a structured career memory with your own sections, entries, dates, credentials, and evidence.",
  },
  {
    n: "02",
    title: "Get a base CV, then tailor it",
    body: "The studio builds one canonical base CV from your whole memory. For each application it selects the highest-signal evidence from that same memory, fits the page target, and compiles a clean, ATS-readable LaTeX CV. Optional saved angles only nudge positioning — they never hide relevant evidence.",
  },
  {
    n: "03",
    title: "Tailor to a real job",
    body: "Paste a posting or a link. The app maps requirements to your evidence, rewrites the bullets, flags gaps, and writes a cover letter that argues from your record instead of restating it.",
  },
];

export default async function HomePage() {
  const user = await getSessionUser();
  if (user) redirect("/dashboard");

  return (
    <div className="landing-bg min-h-screen">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-5 sm:px-6 sm:py-6">
        <div className="flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-lg bg-stone-950 font-serif text-lg font-bold text-amber-400">
            C
          </span>
          <span className="font-serif text-xl font-bold tracking-tight">CV Studio</span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link href="/login" className="btn-secondary">
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-6 pb-24">
        <section className="grid items-start gap-10 pb-16 pt-8 sm:gap-12 sm:pb-20 sm:pt-10 lg:grid-cols-[1.15fr_0.85fr] lg:pt-16">
          <div>
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-amber-800">
              <span className="size-1.5 rounded-full bg-amber-600" />
              One memory. Every application.
            </p>
            <h1 className="font-serif text-4xl font-bold leading-[1.05] tracking-tight text-[var(--color-ink)] sm:text-5xl md:text-6xl">
              Your career,
              <br />
              written once.
              <br />
              <span className="text-amber-700">Tailored every time.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-stone-600 sm:mt-6 sm:text-lg">
              CV Studio keeps a single source of truth for your professional history, then
              turns it into one base CV and job-specific applications — typeset in LaTeX,
              readable by applicant tracking systems, and honest about what your evidence
              actually supports.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login" className="btn-primary px-5 py-2.5">
                Sign in to your studio
              </Link>
              <a href="#how" className="btn-secondary px-5 py-2.5">
                How it works
              </a>
            </div>
            <p className="mt-4 text-xs text-stone-500">
              Invite-only for now. Use the email your friend invited.
            </p>
          </div>

          <div className="relative">
            <div className="absolute -inset-3 rotate-2 rounded-3xl bg-amber-200/50" />
            <div className="card relative overflow-hidden p-5">
              <div className="mb-4 flex items-center justify-between border-b border-stone-100 pb-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-stone-400">
                  career memory
                </span>
                <span className="pill border-emerald-200 bg-emerald-50 text-emerald-700">verified facts</span>
              </div>
              <div className="space-y-3 text-sm">
                <div className="rounded-xl bg-stone-50 p-3">
                  <p className="font-semibold text-stone-900">AI Automation Lead</p>
                  <p className="text-xs text-stone-500">Minas Tech · Jan 2024 – Nov 2026</p>
                </div>
                <div className="rounded-xl bg-stone-50 p-3">
                  <p className="font-semibold text-stone-900">Product Engineer</p>
                  <p className="text-xs text-stone-500">Amaris Partners · Aug 2026 – Present</p>
                </div>
                <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">tailored for</p>
                  <p className="mt-1 font-medium text-stone-800">Senior Backend Engineer</p>
                  <p className="text-xs text-stone-500">matched 14 requirements · 2 gaps flagged</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="how" className="grid gap-5 md:grid-cols-3">
          {steps.map((step) => (
            <article key={step.n} className="card p-6">
              <p className="font-serif text-3xl font-bold text-amber-700">{step.n}</p>
              <h2 className="mt-4 font-serif text-xl font-bold text-stone-900">{step.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-stone-600">{step.body}</p>
            </article>
          ))}
        </section>

        <section className="mt-14 grid gap-6 rounded-3xl bg-[var(--rail)] p-6 text-[var(--rail-muted)] sm:p-8 md:mt-16 md:grid-cols-3 md:gap-4 md:p-10">
          <div>
            <h3 className="font-serif text-lg font-bold text-[var(--rail-ink)]">No invented facts</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--rail-muted)]">
              Every number and date is checked against your career memory. Anything that
              cannot be traced is flagged before you send it.
            </p>
          </div>
          <div>
            <h3 className="font-serif text-lg font-bold text-[var(--rail-ink)]">Real LaTeX output</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--rail-muted)]">
              You get the PDF and the <code className="text-amber-700">.tex</code> source. Single
              column, no tables, no text boxes — so parsers read it in order.
            </p>
          </div>
          <div>
            <h3 className="font-serif text-lg font-bold text-[var(--rail-ink)]">Gaps are the point</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--rail-muted)]">
              If a posting wants something you cannot prove, CV Studio says so instead of
              quietly filling it in. You decide what to do next.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200 px-4 py-6 text-center text-xs text-stone-500 sm:px-6">
        CV Studio · a shared tool for careful applications
      </footer>
    </div>
  );
}
