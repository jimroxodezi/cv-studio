"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import type { CvDocument } from "@/lib/latex/render";

export type CvRefineOutcome = {
  documentId: string;
  pageCount: number;
  warnings: string[];
  changes: string[];
  atsPreview?: string;
  document: CvDocument;
};

/**
 * Post-generation controls. The model selects the draft; this lets the user
 * correct it without another prompt: pin what must survive later trims, drop
 * what does not belong, or move a section or row to the top. Every action
 * recompiles and saves a new version, so nothing is lost.
 */
export function CvRefinePanel({
  documentId,
  onClose,
  onRefined,
}: {
  documentId: string;
  onClose: () => void;
  onRefined: (outcome: CvRefineOutcome) => void;
}) {
  const [document, setDocument] = useState<CvDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changes, setChanges] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/documents/${documentId}/refine`)
      .then(async (response) => {
        const data = (await response.json()) as { document?: CvDocument; error?: string };
        if (!response.ok || !data.document) throw new Error(data.error || "Could not load the CV.");
        if (!cancelled) setDocument(data.document);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the CV.");
      });
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function act(action: "pin" | "unpin" | "exclude" | "emphasise", kind: "section" | "entry", id: string) {
    if (busy) return;
    if (action === "exclude" && !window.confirm("Remove this from the CV? A new version is saved, so you can go back.")) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/documents/${documentId}/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, kind, id }),
      });
      const data = (await response.json()) as CvRefineOutcome & { error?: string };
      if (!response.ok || !data.documentId) throw new Error(data.error || "Could not apply that change.");
      setDocument(data.document);
      setChanges(data.changes);
      onRefined(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply that change.");
    } finally {
      setBusy(false);
    }
  }

  const pinnedSections = new Set(document?.pins?.sectionIds ?? []);
  const pinnedEntries = new Set(document?.pins?.entryIds ?? []);

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-stone-900/40 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cv-refine-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div className="mx-auto my-3 w-full max-w-3xl sm:my-6" onClick={(event) => event.stopPropagation()}>
        <Card className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="cv-refine-title" className="font-serif text-xl font-bold">
                Review this CV
              </h2>
              <p className="hint">
                Pin what must survive later edits, exclude what does not belong, or move a section or
                row to the top. Each change rebuilds the PDF as a new version.
              </p>
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0 px-2 py-1 text-lg leading-none"
              onClick={onClose}
              disabled={busy}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {error ? <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

          {!document && !error ? (
            <p className="mt-4 text-sm text-stone-500">Loading the CV structure…</p>
          ) : null}

          {document ? (
            <div className="mt-4 space-y-3">
              {document.sections.map((section) => {
                const sectionPinned = pinnedSections.has(section.id);
                return (
                  <div key={section.id} className="rounded-xl border border-stone-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <h3 className="truncate font-serif text-base font-bold text-stone-900">{section.title}</h3>
                        <span className="text-[11px] uppercase tracking-wide text-stone-400">{section.kind}</span>
                        {sectionPinned ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            pinned
                          </span>
                        ) : null}
                      </div>
                      <RowActions
                        pinned={sectionPinned}
                        busy={busy}
                        onPin={() => act(sectionPinned ? "unpin" : "pin", "section", section.id)}
                        onTop={() => act("emphasise", "section", section.id)}
                        onExclude={() => act("exclude", "section", section.id)}
                      />
                    </div>

                    {section.kind === "entries" ? (
                      <ul className="mt-2 divide-y divide-stone-100">
                        {section.entries.map((entry) => {
                          const entryPinned = pinnedEntries.has(entry.id);
                          return (
                            <li key={entry.id} className="py-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-stone-800">{entry.heading}</p>
                                  <p className="text-xs text-stone-500">
                                    {[entry.subheading, entry.location, [entry.start, entry.current ? "Present" : entry.end].filter(Boolean).join(" – ")]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </p>
                                </div>
                                <RowActions
                                  pinned={entryPinned}
                                  busy={busy}
                                  onPin={() => act(entryPinned ? "unpin" : "pin", "entry", entry.id)}
                                  onTop={() => act("emphasise", "entry", entry.id)}
                                  onExclude={() => act("exclude", "entry", entry.id)}
                                />
                              </div>

                              {entry.projects?.length ? (
                                <ul className="mt-2 space-y-1 border-l-2 border-stone-100 pl-3">
                                  {entry.projects.map((project) => {
                                    const projectPinned = pinnedEntries.has(project.id);
                                    return (
                                      <li key={project.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                                        <p className="min-w-0 text-xs text-stone-600">{project.heading}</p>
                                        <RowActions
                                          pinned={projectPinned}
                                          busy={busy}
                                          onPin={() => act(projectPinned ? "unpin" : "pin", "entry", project.id)}
                                          onTop={() => act("emphasise", "entry", project.id)}
                                          onExclude={() => act("exclude", "entry", project.id)}
                                        />
                                      </li>
                                    );
                                  })}
                                </ul>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}

                    {section.kind === "groups" ? (
                      <p className="mt-2 text-xs text-stone-500">
                        {section.groups.map((group) => `${group.label}: ${group.items.join(", ")}`).join(" · ")}
                      </p>
                    ) : null}

                    {section.kind === "text" ? (
                      <p className="mt-2 line-clamp-3 text-xs text-stone-500">{section.text}</p>
                    ) : null}
                  </div>
                );
              })}

              {changes.length ? (
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">What changed</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm text-stone-700">
                    {changes.map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex justify-end">
                <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
                  Close
                </button>
              </div>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

function RowActions({
  pinned,
  busy,
  onPin,
  onTop,
  onExclude,
}: {
  pinned: boolean;
  busy: boolean;
  onPin: () => void;
  onTop: () => void;
  onExclude: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1">
      <button type="button" className="pill border-stone-200 bg-white px-2 py-0.5 text-[11px]" onClick={onPin} disabled={busy}>
        {pinned ? "Unpin" : "Pin"}
      </button>
      <button type="button" className="pill border-stone-200 bg-white px-2 py-0.5 text-[11px]" onClick={onTop} disabled={busy}>
        ↑ Top
      </button>
      <button
        type="button"
        className="pill border-red-200 bg-red-50 px-2 py-0.5 text-[11px] text-red-700"
        onClick={onExclude}
        disabled={busy}
      >
        Exclude
      </button>
    </div>
  );
}
