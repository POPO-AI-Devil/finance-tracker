import { formatSubscriptionsCsv } from "@/lib/csv";
import { getTodayDateString } from "@/lib/finance";
import { listSubscriptions } from "@/lib/queries";
import { buildSafeCsvFilename } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { items } = listSubscriptions(undefined, new URL(request.url).searchParams.get("provider")?.trim());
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
