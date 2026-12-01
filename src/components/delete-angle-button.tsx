"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Delete a saved angle. The base CV and applications are untouched; documents
 * built from the angle remain with a null variant link.
 */
export function DeleteAngleButton({
  variantId,
  redirect = false,
  label = "Delete",
  className = "btn-secondary px-3 py-1.5 text-xs text-red-700",
}: {
  variantId: string;
  /** True on the angle page; false on the list. */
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
      "Delete this saved angle? Your career memory, base CV and applications are not affected.",
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/variants/${variantId}`, { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not delete this angle.");
      if (redirect) router.push("/variants");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this angle.");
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
