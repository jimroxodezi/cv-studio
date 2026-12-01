"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Field } from "@/components/ui";

export function NewJobForm({
  variants,
  defaultVariantId,
  defaultPageTarget = 1,
}: {
  variants: Array<{ id: string; name: string; track: string }>;
  defaultVariantId?: string;
  defaultPageTarget?: 1 | 2;
}) {
  const router = useRouter();
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [description, setDescription] = useState("");
  const [variantId, setVariantId] = useState(
    defaultVariantId && variants.some((variant) => variant.id === defaultVariantId) ? defaultVariantId : "",
  );
  const [pageTarget, setPageTarget] = useState<1 | 2>(defaultPageTarget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company, role, sourceUrl, description, pageTarget, variantId: variantId || null }),
      });
      const data = (await response.json()) as { job?: { id: string }; error?: string };
      if (!response.ok || !data.job) throw new Error(data.error || "Could not create the application.");
      router.push(`/jobs/${data.job.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the application.");
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="font-serif text-xl font-bold">New application</h2>
      <p className="hint mb-4">Paste the posting or give a link. Links are fetched server-side; if the site blocks it, paste the text.</p>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Company">
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Acme" />
          </Field>
          <Field label="Role">
            <input className="input" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Senior backend engineer" />
          </Field>
        </div>
        <Field label="Job link" hint="Optional if you paste the description.">
          <input className="input" type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://…" />
        </Field>
        <Field label="Job description" hint="Paste the full posting for the best keyword matching.">
          <textarea
            className="input min-h-40 text-xs leading-relaxed"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Paste the posting here…"
          />
        </Field>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Page target" hint={`Suggested for your experience: ${defaultPageTarget} page${defaultPageTarget === 1 ? "" : "s"}.`}>
            <select
              className="input"
              value={pageTarget}
              onChange={(e) => setPageTarget(Number(e.target.value) === 2 ? 2 : 1)}
            >
              <option value={1}>1 page</option>
              <option value={2}>2 pages</option>
            </select>
          </Field>
          <Field label="Saved angle (optional)" hint="A hint, not a filter. The full memory is always available.">
            <select className="input" value={variantId} onChange={(e) => setVariantId(e.target.value)}>
              <option value="">No saved angle</option>
              {variants.map((variant) => (
                <option key={variant.id} value={variant.id}>
                  {variant.name} ({variant.track})
                </option>
              ))}
            </select>
          </Field>
        </div>
        {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        <button type="submit" className="btn-primary" disabled={busy || (!description.trim() && !sourceUrl.trim())}>
          {busy ? "Creating…" : "Create application"}
        </button>
        {busy && sourceUrl.trim() && !description.trim() ? (
          <p className="hint">Fetching the job page…</p>
        ) : null}
      </form>
    </Card>
  );
}
