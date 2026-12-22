import { formatSubscriptionsCsv } from "@/lib/csv";
import { getTodayDateString } from "@/lib/finance";
import { listSubscriptions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const { items } = listSubscriptions();
  const csv = formatSubscriptionsCsv(items);
  const filename = `subscriptions-${getTodayDateString()}.csv`;

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
