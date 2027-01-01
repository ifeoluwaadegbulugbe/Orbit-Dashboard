import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/server";
import { newYearFeedbackEmail } from "@/lib/email/templates";
import { renderEmail } from "@/lib/email-design/render";
import { overLimit, DAY } from "@/lib/rate-limit";

const TEST_RECIPIENT = "getorbitcrm@gmail.com";
const REPLY_TO = "getorbitcrm@gmail.com";
const SENDER = "Orbit <hello@app.getorbitcrm.com>";
const SUBJECT = "Happy New Year from Orbit! 💗";
const SURVEY_URL = "https://tally.so/r/RWR1b9";
const SEND_LIMIT_KEY = "internal:test-new-year-feedback-email:corrected-copy-v2";

// Also stops concurrent/repeated calls on the same warm server instance.
let sendClaimedInProcess = false;

export async function POST() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // Guard against accidentally falling through to SMTP or a default Resend sender.
  if (process.env.SMTP_USER || process.env.SMTP_PASS) {
    console.error("[new-year-test-email] Refusing send: SMTP is configured; this test is Resend-only.");
    return NextResponse.json({ ok: false, error: "Test sender configuration is not Resend-only." }, { status: 503 });
  }
  if (!process.env.RESEND_API_KEY) {
    console.error("[new-year-test-email] Refusing send: RESEND_API_KEY is missing.");
    return NextResponse.json({ ok: false, error: "Resend is not configured." }, { status: 503 });
  }
  if (configuredValue("RESEND_FROM_EMAIL") !== SENDER || configuredValue("EMAIL_REPLY_TO") !== REPLY_TO) {
    console.error("[new-year-test-email] Refusing send: configured sender or reply-to does not match the approved test values.");
    return NextResponse.json({ ok: false, error: "Sender or reply-to configuration does not match the approved test." }, { status: 503 });
  }

  if (sendClaimedInProcess) {
    return NextResponse.json({ ok: false, error: "The single test send has already been triggered on this server instance." }, { status: 409 });
  }
  sendClaimedInProcess = true;
  if (await overLimit([[SEND_LIMIT_KEY, { max: 1, windowMs: 365 * DAY }]])) {
    console.warn("[new-year-test-email] Duplicate test send blocked by persistent rate limit.");
    return NextResponse.json({ ok: false, error: "The single test send has already been triggered." }, { status: 409 });
  }

  try {
    const content = newYearFeedbackEmail({ firstName: "Ifeoluwa", surveyUrl: SURVEY_URL });
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? "https://getorbitcrm.com";
    const rendered = renderEmail(content, { appUrl });
    const text = rendered.text.replace("HAPPY NEW YEAR! 🎉", "Happy New Year! 🎉");
    const result = await sendEmail({ to: TEST_RECIPIENT, subject: SUBJECT, replyTo: REPLY_TO, html: rendered.html, text });

    if (!result.ok) {
      console.error("[new-year-test-email] Resend did not accept the message.", { skipped: !!result.skipped, error: result.error ?? "unknown provider error" });
      return NextResponse.json({ ok: false, error: result.skipped ? "Resend is not configured." : "Resend did not accept the test email." }, { status: result.skipped ? 503 : 502 });
    }

    console.info("[new-year-test-email] Resend accepted the single test message.", { recipient: TEST_RECIPIENT, id: result.id });
    return NextResponse.json({ ok: true, message: "Resend accepted the test email.", recipient: TEST_RECIPIENT, id: result.id });
  } catch (error) {
    console.error("[new-year-test-email] Unexpected send error.", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: "An unexpected error prevented the test email from being sent." }, { status: 500 });
  }
}

function configuredValue(name: string): string | undefined {
  return process.env[name]?.trim().replace(/^(\")(.+)\1$/, "$2").replace(/^(')(.+)\1$/, "$2").trim() || undefined;
}
