import { NextResponse } from "next/server";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { getPublicNotifySettings, updateNotifySettings } from "@/lib/notify";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    settings: getPublicNotifySettings(),
  });
}

async function handleUpdate(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }

  if (
    bodyRes.empty ||
    !bodyRes.data ||
    typeof bodyRes.data !== "object" ||
    Array.isArray(bodyRes.data)
  ) {
    return NextResponse.json({ error: "请求体必须为 JSON 对象" }, { status: 400 });
  }

  const updated = updateNotifySettings(bodyRes.data);
  if (!updated.ok) {
    return NextResponse.json({ error: updated.error }, { status: 400 });
  }

  return NextResponse.json({
    settings: updated.data,
  });
}

export async function PUT(request: Request) {
  return handleUpdate(request);
}

export async function PATCH(request: Request) {
  return handleUpdate(request);
}
