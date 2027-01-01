import "server-only";
import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/all-rows";
import { newYearFeedbackEmail } from "@/lib/email/templates";
import { renderEmail } from "@/lib/email-design/render";
import { sendEmail } from "@/lib/email/server";
import { signId } from "@/lib/signed-links";
import { NEW_YEAR_BATCH_SIZE, NEW_YEAR_CAMPAIGN, NEW_YEAR_REPLY_TO, NEW_YEAR_SENDER, NEW_YEAR_SUBJECT, NEW_YEAR_SURVEY } from "./new-year-feedback-2027-constants";
export { NEW_YEAR_BATCH_SIZE, NEW_YEAR_CAMPAIGN, NEW_YEAR_SUBJECT, NEW_YEAR_SURVEY } from "./new-year-feedback-2027-constants";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 30 * 60_000;

type Profile = { id: string; email: string | null; full_name: string | null };
type Pref = { user_id: string; product_updates: boolean | null; unsubscribed_at: string | null };
type Suppression = { email: string; reason: "bounce" | "complaint" | "unsubscribe" | "manual" };
type Delivery = { idempotency_key: string; status: string; attempts: number; next_attempt_at: string | null; last_error: string | null };
type ResendSuppression = { id: string; email: string; origin: "bounce" | "complaint" | "manual" };
type Recipient = { email: string; userId: string; firstName: string | null; idempotencyKey: string };

const validEmail = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const normalize = (email: string) => email.trim().toLowerCase();
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

async function resendSuppressions(): Promise<Map<string, ResendSuppression["origin"]>> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("Resend API key is not configured; suppression list could not be verified.");
  const out = new Map<string, ResendSuppression["origin"]>();
  let after: string | undefined;
  for (let page = 0; page < 100; page++) {
    const url = new URL("https://api.resend.com/suppressions");
    url.searchParams.set("limit", "100");
    if (after) url.searchParams.set("after", after);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
    if (!response.ok) throw new Error(`Resend suppression list request failed (${response.status}).`);
    const data = await response.json() as { data?: ResendSuppression[]; has_more?: boolean };
    const rows = data.data ?? [];
    for (const row of rows) out.set(normalize(row.email), row.origin);
    if (!data.has_more || !rows.length) return out;
    after = rows[rows.length - 1].id;
  }
  throw new Error("Resend suppression list exceeded the safe pagination limit.");
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://app.getorbitcrm.com").replace(/\/$/, "");
}

function renderFor(recipient: Pick<Recipient, "userId" | "firstName">) {
  const base = appOrigin();
  const query = `u=${recipient.userId}&t=${signId("unsub", recipient.userId)}`;
  return renderEmail(newYearFeedbackEmail({ firstName: recipient.firstName, surveyUrl: NEW_YEAR_SURVEY }), {
    appUrl: base,
    unsubscribeUrl: `${base}/email/unsubscribe?${query}`,
    preferencesUrl: `${base}/profile#email-preferences`,
    reason: "You're getting this because you have an Orbit account.",
  });
}

function recipientKey(email: string) {
  return `${NEW_YEAR_CAMPAIGN}:${createHash("sha256").update(normalize(email)).digest("hex")}`;
}

export async function getNewYearCampaignPreview() {
  const supabase = createServiceClient();
  const [profilesQ, prefsQ, localSuppQ, deliveriesQ, resendSupp] = await Promise.all([
    allRows<Profile>(() => supabase.from("profiles").select("id, email, full_name").order("id")),
    allRows<Pref>(() => supabase.from("email_preferences").select("user_id, product_updates, unsubscribed_at").order("user_id")),
    allRows<Suppression>(() => supabase.from("email_suppressions").select("email, reason").order("email")),
    allRows<Delivery>(() => supabase.from("lifecycle_emails").select("idempotency_key, status, attempts, next_attempt_at, last_error").eq("campaign", NEW_YEAR_CAMPAIGN).order("idempotency_key")),
    resendSuppressions(),
  ]);
  for (const q of [profilesQ, prefsQ, localSuppQ, deliveriesQ]) if (q.error) throw new Error(`Campaign data query failed: ${q.error.message}`);

  const profiles = profilesQ.data ?? [];
  const prefs = new Map((prefsQ.data ?? []).map((p) => [p.user_id, p]));
  const localSupp = new Map((localSuppQ.data ?? []).map((s) => [normalize(s.email), s.reason]));
  const deliveries = new Map((deliveriesQ.data ?? []).map((d) => [d.idempotency_key, d]));
  const groups = new Map<string, Profile[]>();
  const excluded = { noEmail: 0, invalidEmail: 0, unsubscribed: 0, productUpdatesOff: 0, bounced: 0, complaints: 0, manuallySuppressed: 0, duplicateProfiles: 0 };
  let uniqueValidEmailAddresses = 0;

  for (const profile of profiles) {
    if (!profile.email?.trim()) { excluded.noEmail++; continue; }
    const email = normalize(profile.email);
    if (!validEmail.test(email)) { excluded.invalidEmail++; continue; }
    const list = groups.get(email) ?? [];
    list.push(profile);
    groups.set(email, list);
  }
  uniqueValidEmailAddresses = groups.size;
  const eligible: Recipient[] = [];

  for (const [email, accounts] of groups) {
    excluded.duplicateProfiles += Math.max(0, accounts.length - 1);
    const reason = localSupp.get(email);
    const providerReason = resendSupp.get(email);
    if (reason === "bounce" || providerReason === "bounce") { excluded.bounced++; continue; }
    if (reason === "complaint" || providerReason === "complaint") { excluded.complaints++; continue; }
    if (reason === "manual" || providerReason === "manual") { excluded.manuallySuppressed++; continue; }
    if (reason === "unsubscribe" || accounts.some((p) => !!prefs.get(p.id)?.unsubscribed_at)) { excluded.unsubscribed++; continue; }
    if (accounts.some((p) => prefs.get(p.id)?.product_updates === false)) { excluded.productUpdatesOff++; continue; }
    const profile = accounts[0];
    eligible.push({ email, userId: profile.id, firstName: firstName(profile.full_name), idempotencyKey: recipientKey(email) });
  }

  const statusCounts = { sent: 0, failed: 0, sending: 0, skipped: 0, ready: 0, retryWaiting: 0, retryExhausted: 0 };
  const pending: Recipient[] = [];
  for (const r of eligible) {
    const row = deliveries.get(r.idempotencyKey);
    if (!row) { statusCounts.ready++; pending.push(r); continue; }
    if (row.status === "sent") statusCounts.sent++;
    else if (row.status === "skipped") statusCounts.skipped++;
    else if (row.status === "sending") statusCounts.sending++;
    else if (row.status === "failed") {
      if (row.attempts >= MAX_ATTEMPTS) statusCounts.retryExhausted++;
      else if (row.next_attempt_at && Date.parse(row.next_attempt_at) > Date.now()) statusCounts.retryWaiting++;
      else { statusCounts.ready++; pending.push(r); }
    }
  }

  const sample = eligible.slice(0, 10).map(({ email }) => email);
  const previewContent = renderFor({ userId: eligible[0]?.userId ?? "preview", firstName: eligible[0]?.firstName ?? null });
  const configuredSender = process.env.RESEND_FROM_EMAIL?.trim().replace(/^(["'])(.*)\1$/, "$2").trim() ?? null;
  const configuredReplyTo = process.env.EMAIL_REPLY_TO?.trim() ?? null;
  const smtpConfigured = !!(process.env.SMTP_USER || process.env.SMTP_PASS);
  return {
    campaign: NEW_YEAR_CAMPAIGN,
    registeredBusinesses: profiles.length,
    uniqueValidEmailAddresses,
    eligibleRecipients: eligible.length,
    excludedRecipients: Object.values(excluded).reduce((sum, count) => sum + count, 0) - excluded.duplicateProfiles,
    excluded,
    sample,
    progress: statusCounts,
    readyRecipients: pending.length,
    sendConfiguration: {
      sender: configuredSender,
      replyTo: configuredReplyTo,
      resendConfigured: !!process.env.RESEND_API_KEY,
      smtpConfigured,
      ready: configuredSender === NEW_YEAR_SENDER && configuredReplyTo === NEW_YEAR_REPLY_TO && !!process.env.RESEND_API_KEY && !smtpConfigured,
    },
    preview: { subject: NEW_YEAR_SUBJECT, surveyUrl: NEW_YEAR_SURVEY, html: previewContent.html, text: previewContent.text },
    _pending: pending,
  };
}

export async function sendNewYearBatch(confirmed: boolean) {
  if (!confirmed) throw new Error("Explicit campaign confirmation is required.");
  if (process.env.SMTP_USER || process.env.SMTP_PASS) throw new Error("Campaign sending is paused because SMTP is configured; this campaign is Resend-only.");
  if (!process.env.RESEND_API_KEY) throw new Error("Resend is not configured.");
  const sender = process.env.RESEND_FROM_EMAIL?.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  const replyTo = process.env.EMAIL_REPLY_TO?.trim();
  if (sender !== NEW_YEAR_SENDER || replyTo !== NEW_YEAR_REPLY_TO) throw new Error("Configured sender or reply-to does not match the approved campaign.");

  const preview = await getNewYearCampaignPreview();
  const batch = preview._pending.slice(0, NEW_YEAR_BATCH_SIZE);
  const supabase = createServiceClient();
  const outcomes: { email: string; status: "sent" | "failed" | "skipped"; error?: string }[] = [];
  for (const recipient of batch) {
    const { data: inserted, error: insertError } = await supabase.from("lifecycle_emails").insert({
      user_id: recipient.userId,
      campaign: NEW_YEAR_CAMPAIGN,
      category: "product_updates",
      idempotency_key: recipient.idempotencyKey,
      to_email: recipient.email,
      subject: NEW_YEAR_SUBJECT,
      status: "sending",
      attempts: 1,
    }).select("id").maybeSingle();

    let rowId = inserted?.id as string | undefined;
    let attempts = 1;
    if (insertError?.code === "23505") {
      const { data: existing } = await supabase.from("lifecycle_emails").select("id, status, attempts, next_attempt_at").eq("idempotency_key", recipient.idempotencyKey).maybeSingle();
      if (!existing || existing.status !== "failed" || existing.attempts >= MAX_ATTEMPTS || (existing.next_attempt_at && Date.parse(existing.next_attempt_at) > Date.now())) {
        outcomes.push({ email: recipient.email, status: "skipped", error: "Already claimed, completed, or waiting for retry." });
        continue;
      }
      attempts = existing.attempts + 1;
      const { data: claimed } = await supabase.from("lifecycle_emails").update({ status: "sending", attempts, last_error: null, next_attempt_at: null })
        .eq("id", existing.id).eq("status", "failed").eq("attempts", existing.attempts).select("id").maybeSingle();
      if (!claimed) { outcomes.push({ email: recipient.email, status: "skipped", error: "Another campaign worker claimed this recipient." }); continue; }
      rowId = claimed.id;
    } else if (insertError || !rowId) {
      const message = insertError?.message ?? "Could not claim recipient.";
      console.error("[new-year-campaign] claim failed", { email: recipient.email, error: message });
      outcomes.push({ email: recipient.email, status: "failed", error: "Could not claim recipient." });
      continue;
    }

    const base = appOrigin();
    const query = `u=${recipient.userId}&t=${signId("unsub", recipient.userId)}`;
    const content = renderEmail(newYearFeedbackEmail({ firstName: recipient.firstName, surveyUrl: NEW_YEAR_SURVEY }), {
      appUrl: base,
      unsubscribeUrl: `${base}/email/unsubscribe?${query}`,
      preferencesUrl: `${base}/profile#email-preferences`,
      reason: "You're getting this because you have an Orbit account.",
    });
    const result = await sendEmail({
      to: recipient.email,
      subject: NEW_YEAR_SUBJECT,
      replyTo,
      html: content.html,
      text: content.text,
      idempotencyKey: recipient.idempotencyKey,
      headers: { "List-Unsubscribe": `<${base}/api/email/unsubscribe?${query}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    if (result.ok) {
      await supabase.from("lifecycle_emails").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", rowId);
      outcomes.push({ email: recipient.email, status: "sent" });
    } else {
      const error = result.error ?? "Email provider did not accept the message.";
      const status = result.permanent ? "skipped" : "failed";
      await supabase.from("lifecycle_emails").update({
        status,
        last_error: error.slice(0, 500),
        next_attempt_at: !result.permanent && attempts < MAX_ATTEMPTS ? new Date(Date.now() + RETRY_DELAY_MS * attempts).toISOString() : null,
      }).eq("id", rowId);
      if (result.permanent) await supabase.from("email_suppressions").upsert({ email: recipient.email, reason: "bounce", detail: error.slice(0, 300) });
      console.warn("[new-year-campaign] delivery attempt failed", { email: recipient.email, attempts, permanent: !!result.permanent, error });
      outcomes.push({ email: recipient.email, status, error: "Provider did not accept the email; see campaign log." });
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const after = await getNewYearCampaignPreview();
  return { campaign: NEW_YEAR_CAMPAIGN, batchSize: batch.length, outcomes, progress: after.progress, remaining: after.readyRecipients };
}
