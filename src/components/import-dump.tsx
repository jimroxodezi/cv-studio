"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ImportResult, ProfileSection, ProfileSuggestion } from "@/lib/profile";
import { Badge, Card } from "@/components/ui";

function SectionSummary({ section }: { section: ProfileSection }) {
  const count =
    section.kind === "entries" ? section.entries.length : section.kind === "groups" ? section.groups.length : 0;
  return (
    <div className="rounded-xl bg-stone-50 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-stone-900">{section.title}</p>
        <Badge>{section.kind === "text" ? "prose" : `${count} ${section.kind === "entries" ? "rows" : "lists"}`}</Badge>
      </div>
      {section.kind === "entries"
        ? section.entries.slice(0, 4).map((entry) => (
            <p key={entry.id} className="mt-1 text-xs text-stone-500">
              {entry.heading}
              {entry.subheading ? ` · ${entry.subheading}` : ""}
              {entry.start || entry.end ? ` · ${entry.start}${entry.end ? ` – ${entry.end}` : ""}` : ""}
            </p>
          ))
        : null}
      {section.kind === "groups"
        ? section.groups.slice(0, 4).map((group) => (
            <p key={group.id} className="mt-1 text-xs text-stone-500">
              {group.label}: {group.items.slice(0, 5).join(", ")}
            </p>
          ))
        : null}
      {section.kind === "text" && section.text ? (
        <p className="mt-1 line-clamp-2 text-xs text-stone-500">{section.text}</p>
      ) : null}
    </div>
  );
}

function SuggestionList({ suggestions }: { suggestions: ProfileSuggestion[] }) {
  const tones: Record<ProfileSuggestion["priority"], "amber" | "neutral"> = {
    high: "amber",
    medium: "neutral",
    low: "neutral",
  };
  const labels: Record<ProfileSuggestion["priority"], string> = {
    high: "Important",
    medium: "Useful",
    low: "Optional",
  };

  return (
    <ul className="mt-2 space-y-2">
      {suggestions.map((suggestion) => (
        <li key={`${suggestion.area}-${suggestion.text}`} className="flex items-start gap-2 text-sm">
          <Badge tone={tones[suggestion.priority]}>{labels[suggestion.priority]}</Badge>
          <span className="text-stone-700">
            <span className="font-semibold text-stone-900">{suggestion.area}:</span> {suggestion.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ImportDump() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);

  async function extract(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const form = new FormData();
      if (file) form.set("file", file);
      else form.set("text", text);
      const response = await fetch("/api/profile/extract", { method: "POST", body: form });
      const data = (await response.json()) as ImportResult & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read that dump.");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that dump.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!result) return;
    setApplying(true);
    setError("");
    try {
      const save = await fetch("/api/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        // Tags this as a replacement so the previous memory is snapshotted first.
        body: JSON.stringify({ data: result.profile, rawDump: text, reason: "import" }),
      });
      const saved = (await save.json()) as { error?: string };
      if (!save.ok) throw new Error(saved.error || "Could not save the memory.");

      // The server repoints saved angles and resets the canonical base CV to
      // the new memory. Send the user to the base so they can review it.
      router.push("/base");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the memory.");
      setApplying(false);
    }
  }

  if (result) {
    const profile = result.profile;
    const entryCount = profile.sections.reduce(
      (total, section) => total + (section.kind === "entries" ? section.entries.length : 0),
      0,
    );
    const listCount = profile.sections.reduce(
      (total, section) => total + (section.kind === "groups" ? section.groups.length : 0),
      0,
    );
    const hasContent = profile.sections.some((section) =>
      section.kind === "entries"
        ? section.entries.length > 0
        : section.kind === "groups"
          ? section.groups.some((group) => group.items.length > 0)
          : section.text.trim().length > 0,
    );

    return (
      <div className="space-y-5">
        <div
          className={`rounded-xl border p-4 text-sm ${
            hasContent
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {hasContent ? (
            <>
              Extracted {profile.sections.length} sections, {entryCount} rows, and {listCount} labelled lists. Check
              the section titles before saving — rename them to match your field. Anything the dump did not say is
              left blank and listed below, never filled in.
            </>
          ) : (
            <>
              This dump is thin. The CV will be built from what is here and nothing more — expect a short CV plus a
              list of what to add. Nothing has been invented.
            </>
          )}
        </div>

        <Card className="p-6">
          <h2 className="font-serif text-xl font-bold">{profile.identity.fullName || "Your memory"}</h2>
          <p className="mt-1 text-sm text-stone-600">{profile.headline}</p>
          <div className="mt-1 text-xs text-stone-500">
            {profile.identity.email}
            {profile.identity.location ? ` · ${profile.identity.location}` : ""}
          </div>
          {profile.sections.length ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {profile.sections.map((section) => (
                <SectionSummary key={section.id} section={section} />
              ))}
            </div>
          ) : (
            <p className="mt-4 text-sm text-stone-500">
              No sections were extracted. You can still save the memory, but the CV will only have your name and
              contact details until you add history.
            </p>
          )}
          {result.suggestedTracks.length ? (
            <p className="mt-4 text-xs leading-relaxed text-stone-500">
              Suggested directions: {result.suggestedTracks.join(", ")}. Angles are optional presets now — save
              one from a tailored CV when it is genuinely useful.
            </p>
          ) : null}
        </Card>

        {result.suggestions.length ? (
          <Card className="border-sky-200 bg-sky-50/50 p-5">
            <h3 className="font-serif text-lg font-bold text-sky-950">Make this CV stronger</h3>
            <p className="mt-1 text-sm text-sky-900/80">
              The fastest way to improve the result is to add these facts. Each one is information only you can
              supply.
            </p>
            <SuggestionList suggestions={result.suggestions} />
          </Card>
        ) : null}

        {result.gaps.length ? (
          <Card className="border-amber-200 bg-amber-50/60 p-5">
            <h3 className="font-serif text-lg font-bold text-amber-900">What the dump did not say</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900">
              {result.gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </Card>
        ) : null}

        {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" onClick={apply} disabled={applying}>
            {applying ? "Saving…" : "Use this memory"}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setResult(null)} disabled={applying}>
            Back
          </button>
        </div>
        <p className="hint">
          This replaces the current career memory. Your base CV is rebuilt from it, and saved angles are re-pointed
          at the new sections. You will land on the base CV to review it.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={extract} className="space-y-5">
      <Card className="p-6">
        <label className="block">
          <span className="label">Paste your professional dump</span>
          <textarea
            className="input min-h-64 font-mono text-xs leading-relaxed"
            placeholder="Paste an old CV, LinkedIn export, or rough notes. Include dates, employers, qualifications, numbers, and anything you are unsure about — the extractor will tell you what is missing."
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={Boolean(file)}
          />
        </label>
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-dashed border-stone-300 bg-stone-50 p-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-semibold text-stone-800">Or upload a file</p>
            <p className="hint">PDF, DOCX, Markdown, or text · up to 8 MB</p>
          </div>
          <input
            type="file"
            accept=".pdf,.docx,.txt,.md,.markdown"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm"
          />
        </div>
        {file ? (
          <p className="mt-2 text-xs text-stone-500">
            Using {file.name}.{" "}
            <button type="button" className="font-semibold text-amber-800 underline" onClick={() => setFile(null)}>
              Remove file
            </button>
          </p>
        ) : null}
      </Card>

      {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={busy || (!text.trim() && !file)}>
          {busy ? "Reading your dump…" : "Extract career memory"}
        </button>
        <p className="hint">This uses one AI generation. It can take 30–60 seconds.</p>
      </div>
    </form>
  );
}
