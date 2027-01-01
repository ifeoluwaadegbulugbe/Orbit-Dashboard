"use client";

import { useCallback, useEffect, useState } from "react";
import { NEW_YEAR_CONFIRMATION, NEW_YEAR_SUBJECT } from "@/lib/campaigns/new-year-feedback-2027-constants";

type Preview = {
  campaign: string;
  registeredBusinesses: number;
  uniqueValidEmailAddresses: number;
  eligibleRecipients: number;
  excludedRecipients: number;
  excluded: Record<string, number>;
  sample: string[];
  readyRecipients: number;
  progress: Record<string, number>;
  sendConfiguration: { sender: string | null; replyTo: string | null; resendConfigured: boolean; smtpConfigured: boolean; ready: boolean };
  preview: { subject: string; surveyUrl: string; html: string; text: string };
};
type Outcome = { email: string; status: "sent" | "failed" | "skipped"; error?: string };

const labels: Record<string, string> = {
  noEmail: "No email",
  invalidEmail: "Invalid email",
  unsubscribed: "Unsubscribed",
  productUpdatesOff: "Product updates disabled",
  bounced: "Resend bounce suppression",
  complaints: "Resend spam complaint suppression",
  manuallySuppressed: "Manual suppression",
  duplicateProfiles: "Duplicate profiles (deduplicated)",
};

export function NewYearCampaignAdmin() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmation, setConfirmation] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/campaigns/new-year-feedback-2027", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Preview failed.");
      setPreview(data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Preview failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function sendBatch() {
    if (confirmation !== NEW_YEAR_CONFIRMATION || sending) return;
    setSending(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/campaigns/new-year-feedback-2027", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Batch failed.");
      const current = (data.outcomes ?? []) as Outcome[];
      setOutcomes((old) => [...old, ...current]);
      setMessage(`Batch finished: ${current.filter((x) => x.status === "sent").length} accepted, ${current.filter((x) => x.status === "failed").length} failed, ${current.filter((x) => x.status === "skipped").length} skipped. ${data.remaining} ready for another batch.`);
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Batch failed.");
    } finally {
      setSending(false);
    }
  }

  return <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
    <header>
      <p className="text-sm font-semibold text-pink-700">Admin · Campaign preview</p>
      <h1 className="mt-1 text-2xl font-bold">Orbit New Year feedback email</h1>
      <p className="mt-2 text-sm text-slate-600">This page does not send email when opened. Sending is a separate, phrase-confirmed action in batches of 10.</p>
    </header>

    {loading && <p role="status">Loading live audience and suppression data…</p>}
    {message && <p role="status" className="rounded-lg border p-3 text-sm">{message}</p>}
    {preview && <>
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Audience totals">
        <Metric label="Registered businesses" value={preview.registeredBusinesses} />
        <Metric label="Unique valid addresses" value={preview.uniqueValidEmailAddresses} />
        <Metric label="Eligible recipients" value={preview.eligibleRecipients} />
        <Metric label="Excluded recipients" value={preview.excludedRecipients} />
        <Metric label="Already sent" value={preview.progress.sent ?? 0} />
        <Metric label="Ready to send" value={preview.readyRecipients} />
        <Metric label="Failed attempts" value={preview.progress.failed ?? 0} />
        <Metric label="Skipped / claimed" value={(preview.progress.skipped ?? 0) + (preview.progress.sending ?? 0)} />
        <Metric label="Waiting to retry" value={preview.progress.retryWaiting ?? 0} />
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">Exclusions</h2>
        <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          {Object.entries(preview.excluded).filter(([, count]) => count > 0).map(([key, count]) => <li key={key}>{labels[key] ?? key}: <strong>{count}</strong></li>)}
          {!Object.values(preview.excluded).some(Boolean) && <li>No exclusions at preview time.</li>}
        </ul>
        <p className="mt-3 text-xs text-slate-500">Counts are recalculated from profiles, email_preferences, the local email_suppressions table and Resend’s suppression list before each batch.</p>
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">Sample eligible addresses</h2>
        <ul className="mt-2 list-inside list-disc text-sm">{preview.sample.map((email) => <li key={email}>{email}</li>)}</ul>
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">Exact email preview</h2>
        <p className="mt-2 text-sm"><strong>Sender:</strong> {preview.sendConfiguration.sender ?? "Not configured"}</p>
        <p className="mt-1 text-sm"><strong>Reply-to:</strong> {preview.sendConfiguration.replyTo ?? "Not configured"}</p>
        <p className="mt-2 text-sm"><strong>Subject:</strong> {NEW_YEAR_SUBJECT}</p>
        <p className="mt-1 break-all text-sm"><strong>Survey:</strong> {preview.preview.surveyUrl}</p>
        <p className="mt-2 text-sm" role="status">Resend-only configuration: {preview.sendConfiguration.ready ? "ready" : "blocked"}</p>
        <iframe title="Rendered New Year feedback email" srcDoc={preview.preview.html} className="mt-3 h-[720px] w-full rounded-lg border bg-slate-50" />
        <details className="mt-3"><summary className="cursor-pointer text-sm font-semibold">Plain-text version</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs">{preview.preview.text}</pre></details>
      </section>

      <section className="rounded-xl border border-rose-200 bg-rose-50 p-4">
        <h2 className="font-semibold">Explicit send confirmation</h2>
        <p className="mt-1 text-sm">Each click sends at most 10 pending recipients. Review the preview above, then type the exact phrase below. Repeat for subsequent batches. Sent addresses are protected by the campaign ledger and Resend idempotency.</p>
        <label className="mt-3 block text-sm font-medium" htmlFor="campaign-confirmation">Confirmation phrase</label>
        <input id="campaign-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm" autoComplete="off" />
        <button type="button" onClick={() => void sendBatch()} disabled={confirmation !== NEW_YEAR_CONFIRMATION || sending || !preview.readyRecipients} className="mt-3 rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
          {sending ? "Sending batch…" : `Send next batch (up to 10)`}
        </button>
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">Recent batch outcomes</h2>
        {outcomes.length ? <ul className="mt-2 space-y-1 text-sm">{outcomes.slice(-30).map((item, index) => <li key={`${item.email}-${index}`}><span className="font-medium">{item.status}</span> · {item.email}{item.error ? ` · ${item.error}` : ""}</li>)}</ul> : <p className="mt-2 text-sm text-slate-500">No batches launched in this page session.</p>}
      </section>
    </>}
  </main>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{value.toLocaleString()}</p></div>;
}
