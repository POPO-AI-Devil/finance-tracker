import { NextResponse } from "next/server";
import {
  MAX_RESTORE_BODY_BYTES,
  previewJsonRestore,
  readJsonBodyWithLimit,
} from "@/lib/backup";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_RESTORE_BODY_BYTES);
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

  const body = bodyRes.data as Record<string, unknown>;
  if (!("backup" in body) || body.backup === undefined) {
    return NextResponse.json({ error: "缺少 backup 字段" }, { status: 400 });
  }

  const preview = previewJsonRestore(body.backup);
  if (!preview.ok) {
    return NextResponse.json({ error: preview.error }, { status: 400 });
  }

  return NextResponse.json(preview.data);
}
