"use client";

import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui";

export type CvEditOutcome = {
  documentId: string;
  pageCount: number;
  warnings: string[];
  changes: string[];
  notes: string;
  model: string;
  atsPreview?: string;
};

const SUGGESTIONS = [
  "Cut it down to one page",
  "Shorten the summary to two lines",
  "Move Projects above Experience",
  "Trim the weakest bullet from each role",
];

/**
 * The PDF is the deliverable, not the editable thing. This dialog turns a plain
 * instruction into a new compiled version: it edits the structured CV, pins
 * every employer, title and date, then rebuilds the LaTeX.
 */
export function CvEditPanel({
  open,
  documentId,
  onClose,
  onEdited,
}: {
  open: boolean;
  documentId: string;
  onClose: () => void;
  onEdited: (outcome: CvEditOutcome) => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<CvEditOutcome | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const requestClose = () => {
    if (!busy) onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  async function applyEdit() {
    const request = instruction.trim();
    if (!request || busy) return;

    const controller = new AbortController();
    abortRef.current = controller;
    // Backstop only: the provider (90s) and R2 (30s) have their own limits.
    const timeout = setTimeout(() => controller.abort(), 140_000);
    const ticker = setInterval(() => setElapsed((value) => value + 1), 1000);
    setElapsed(0);
    setBusy(true);
    setError("");

    try {
      const response = await fetch(`/api/documents/${documentId}/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: request }),
        signal: controller.signal,
      });
      const data = (await response.json()) as CvEditOutcome & { error?: string };
      if (!response.ok || !data.documentId) throw new Error(data.error || "Could not apply that edit.");
      setOutcome(data);
      setInstruction("");
      onEdited(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError(
          "This edit took too long and the browser stopped waiting. Check the version list before retrying; a version may still have been saved.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Could not apply that edit.");
      }
    } finally {
      clearTimeout(timeout);
      clearInterval(ticker);
      abortRef.current = null;
      setBusy(false);
      setElapsed(0);
    }
  }

  function suggest(text: string) {
    setInstruction((current) => (current.trim() ? `${current.trim()} ${text}` : text));
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-stone-900/40 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cv-edit-title"
      onClick={requestClose}
    >
      <div className="mx-auto my-3 w-full max-w-2xl sm:my-6" onClick={(event) => event.stopPropagation()}>
        <Card className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="cv-edit-title" className="font-serif text-xl font-bold">
                Edit this CV
              </h2>
              <p className="hint">
                Describe the change in plain words. The editor cuts, reorders and rewords what your
                career memory already supports; it never adds a fact. Each edit is saved as a new
                version, so nothing is lost.
              </p>
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0 px-2 py-1 text-lg leading-none"
              onClick={requestClose}
              disabled={busy}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="pill border-stone-200 bg-stone-50 text-stone-600 hover:border-stone-300 hover:text-stone-900"
                onClick={() => suggest(suggestion)}
                disabled={busy}
              >
                {suggestion}
              </button>
            ))}
          </div>

          <textarea
            className="input mt-3 min-h-28 text-sm leading-relaxed"
            placeholder="e.g. Cut the summary to two lines, move Projects above Experience, and drop the oldest bullet under Pigra Labs."
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void applyEdit();
              }
            }}
            maxLength={2000}
            disabled={busy}
            autoFocus
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-stone-500">
              {instruction.trim().length}/2000 · Ctrl+Enter applies
            </p>
            <div className="flex flex-wrap gap-2">
              {busy ? (
                <button type="button" className="btn-secondary" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </button>
              ) : (
                <button type="button" className="btn-secondary" onClick={requestClose}>
                  Close
                </button>
              )}
              <button type="button" className="btn-primary" onClick={applyEdit} disabled={busy || !instruction.trim()}>
                {busy ? `Editing… ${elapsed}s` : "Apply edit"}
              </button>
            </div>
          </div>

          {busy ? (
            <p className="mt-3 text-xs text-stone-500">
              {elapsed < 20
                ? "Editing the CV, checking it against the memory, then recompiling the PDF. Usually 10–40 seconds."
                : `Still working… ${elapsed}s. You can cancel; if you do, check the version list before retrying.`}
            </p>
          ) : null}
          {error ? <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

          {outcome ? (
            <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                {outcome.changes.length
                  ? "What the editor did"
                  : outcome.notes
                    ? "No visible change — see notes"
                    : "No change made"}
              </p>
              {outcome.changes.length ? (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm leading-relaxed text-stone-700">
                  {outcome.changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ) : null}
              {outcome.notes ? (
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-stone-500">{outcome.notes}</p>
              ) : null}
              {outcome.warnings.length ? (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-amber-800">
                  {outcome.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 text-xs text-stone-500">
                {outcome.pageCount} page{outcome.pageCount === 1 ? "" : "s"} now. The preview behind
                this dialog is the rebuilt PDF.
              </p>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
