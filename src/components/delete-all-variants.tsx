"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Field } from "@/components/ui";

/**
 * Remove every saved angle at once. The canonical base CV is not included.
 * Mirrors ClearMemory's typed confirmation so a bulk destructive action can
 * never fire from a stray click.
 */
export function DeleteAllVariants({ count }: { count: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function removeAll() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/variants", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not delete the angles.");
      setOpen(false);
      setConfirm("");
      setBusy(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the angles.");
      setBusy(false);
    }
  }

  const noun = count === 1 ? "angle" : "angles";

  return (
    <Card className="border-red-200 bg-red-50/40 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="font-serif text-lg font-bold text-red-900">Delete every saved angle</h2>
          <p className="mt-1 text-sm leading-relaxed text-red-900/80">
            Removes {count === 1 ? "your saved angle" : <><strong>{count} saved angles</strong></>}. Your
            base CV and career memory are not touched, and applications stay put — any CVs built from
            an angle remain in their application, just unlinked.
          </p>
        </div>
        {open ? null : (
          <button
            type="button"
            className="btn-danger shrink-0"
            onClick={() => {
              setOpen(true);
              setConfirm("");
              setError("");
            }}
          >
            Delete all angles
          </button>
        )}
      </div>

      {open ? (
        <div className="mt-4 space-y-3">
          <div className="max-w-xs">
            <Field label="Type DELETE to confirm" hint="This cannot be undone.">
              <input
                className="input"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="DELETE"
                autoComplete="off"
                aria-label="Type DELETE to confirm"
              />
            </Field>
          </div>
          {error ? <p className="rounded-lg bg-red-100 p-3 text-sm text-red-800">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-danger-solid"
              onClick={removeAll}
              disabled={busy || confirm.trim().toUpperCase() !== "DELETE"}
            >
              {busy ? "Deleting…" : `Delete ${count} ${noun}`}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setOpen(false);
                setConfirm("");
                setError("");
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
