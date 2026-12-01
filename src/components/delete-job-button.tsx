"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Delete an application, its CV versions, cover letters and stored PDFs.
 * The API removes the R2 objects after the row cascade.
 */
export function DeleteJobButton({
  jobId,
  redirect = false,
  label = "Delete",
  className = "btn-secondary px-3 py-1.5 text-xs text-red-700",
}: {
  jobId: string;
  /** True on the application page; false on the list. */
  redirect?: boolean;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (busy) return;
    const confirmed = window.confirm(
      "Delete this application, every CV and cover-letter version built for it, and their stored PDFs? This cannot be undone.",
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/jobs/${jobId}`, { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not delete this application.");
      if (redirect) router.push("/jobs");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this application.");
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" className={className} onClick={remove} disabled={busy}>
        {busy ? "Deleting…" : label}
      </button>
      {error ? <span className="max-w-56 text-xs text-red-700">{error}</span> : null}
    </span>
  );
}
