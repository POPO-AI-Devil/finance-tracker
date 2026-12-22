import { NextResponse } from "next/server";
import { formatPurchasesCsv } from "@/lib/csv";
import { getTodayDateString } from "@/lib/finance";
import { listPurchases } from "@/lib/queries";
import { serverErrorResponse } from "@/lib/request-guard";
import { buildSafeCsvFilename, parsePurchaseFilterParams } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parsePurchaseFilterParams(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const items = listPurchases(parsed.data);
    const csv = formatPurchasesCsv(items);
    const dateSuffix = getTodayDateString();
    const filename = buildSafeCsvFilename("purchases", parsed.data.month ?? dateSuffix);

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverErrorResponse("export:purchases", err, "导出购物记录 CSV 失败，请查看服务端日志");
  }
}
