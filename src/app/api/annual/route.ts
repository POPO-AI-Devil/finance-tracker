import { NextResponse } from "next/server";
import { getAnnualData } from "@/lib/queries";
import { serverErrorResponse } from "@/lib/request-guard";
import { parseYearQueryParam } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseYearQueryParam(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const data = getAnnualData(parsed.data.year);
    return NextResponse.json(data);
  } catch (err) {
    return serverErrorResponse("annual:get", err, "加载年度汇总失败，请查看服务端日志");
  }
}
