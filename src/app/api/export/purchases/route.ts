import { formatPurchasesCsv } from "@/lib/csv";
import { getTodayDateString } from "@/lib/finance";
import { listPurchases } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month") ?? undefined;
  const rawCategoryId = searchParams.get("categoryId");
  const categoryId = rawCategoryId ? Number(rawCategoryId) : undefined;
  const search = searchParams.get("search") ?? undefined;

  const items = listPurchases({ month, categoryId, search });
  const csv = formatPurchasesCsv(items);
  const dateSuffix = getTodayDateString();
  const filename = month ? `purchases-${month}.csv` : `purchases-${dateSuffix}.csv`;

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
