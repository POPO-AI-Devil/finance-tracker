import { NextResponse } from "next/server";
import { listNotificationLogs } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const rawLimit = new URL(request.url).searchParams.get("limit");
  let limit = 20;
  if (rawLimit !== null && rawLimit !== "") {
    const trimmed = rawLimit.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      return NextResponse.json({ error: "limit 参数必须为正整数" }, { status: 400 });
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      return NextResponse.json({ error: "limit 参数须在 1 到 100 之间" }, { status: 400 });
    }
    limit = parsed;
  }

  return NextResponse.json({
    logs: listNotificationLogs(limit),
  });
}
