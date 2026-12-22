import { NextResponse } from "next/server";
import { getDashboardData } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month") ?? undefined;
  const data = getDashboardData(month);
  return NextResponse.json(data);
}
