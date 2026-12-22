import { NextResponse } from "next/server";
import { getDashboardData } from "@/lib/queries";
import { parseDashboardQueryParams } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseDashboardQueryParams(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const data = getDashboardData(parsed.data);
  return NextResponse.json(data);
}
