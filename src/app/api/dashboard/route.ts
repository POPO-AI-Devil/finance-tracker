import { NextResponse } from "next/server";
import { getDashboardData } from "@/lib/queries";
import { serverErrorResponse } from "@/lib/request-guard";
import { parseDashboardQueryParams } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseDashboardQueryParams(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const data = getDashboardData(parsed.data);
    return NextResponse.json(data);
  } catch (err) {
    return serverErrorResponse("dashboard:get", err, "加载统计看板失败，请查看服务端日志");
  }
}
