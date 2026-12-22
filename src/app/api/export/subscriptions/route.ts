import { NextResponse } from "next/server";
import { formatSubscriptionsCsv } from "@/lib/csv";
import { getTodayDateString } from "@/lib/finance";
import { listSubscriptions } from "@/lib/queries";
import { buildSafeCsvFilename, parseSubscriptionFilterParams } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseSubscriptionFilterParams(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { items } = listSubscriptions(undefined, parsed.data, false);
  const csv = formatSubscriptionsCsv(items);
  const filename = buildSafeCsvFilename("subscriptions", getTodayDateString());

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
