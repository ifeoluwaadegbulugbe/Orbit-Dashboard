import { NextResponse } from "next/server";
import { getAdminUser } from "@/lib/admin";
import { getNewYearCampaignPreview, sendNewYearBatch } from "@/lib/campaigns/new-year-feedback-2027";
import { NEW_YEAR_CONFIRMATION } from "@/lib/campaigns/new-year-feedback-2027-constants";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  if (!(await getAdminUser())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const preview = await getNewYearCampaignPreview();
    const { _pending: _discard, ...safePreview } = preview;
    return NextResponse.json(safePreview, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[new-year-campaign] preview failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Campaign preview failed. Check server diagnostics and campaign configuration." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!(await getAdminUser())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const body = await request.json().catch(() => null) as { confirmation?: unknown } | null;
    const confirmed = body?.confirmation === NEW_YEAR_CONFIRMATION;
    if (!confirmed) return NextResponse.json({ error: `Type “${NEW_YEAR_CONFIRMATION}” to confirm the next batch.` }, { status: 400 });
    const result = await sendNewYearBatch(confirmed);
    console.info("[new-year-campaign] batch finished", {
      campaign: result.campaign,
      batchSize: result.batchSize,
      sent: result.outcomes.filter((x) => x.status === "sent").length,
      failed: result.outcomes.filter((x) => x.status === "failed").length,
      skipped: result.outcomes.filter((x) => x.status === "skipped").length,
      remaining: result.remaining,
    });
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[new-year-campaign] batch failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Campaign batch failed." }, { status: 503 });
  }
}
