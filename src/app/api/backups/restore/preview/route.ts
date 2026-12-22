import { NextResponse } from "next/server";
import {
  assertAllowedKeys,
  getJsonMaxBytes,
  previewJsonRestore,
  readJsonBodyWithLimit,
} from "@/lib/backup";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

const RESTORE_PREVIEW_KEYS: ReadonlySet<string> = new Set(["backup"]);

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, getJsonMaxBytes());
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
  const keysCheck = assertAllowedKeys(body, RESTORE_PREVIEW_KEYS, "预览请求体");
  if (!keysCheck.ok) {
    return NextResponse.json({ error: keysCheck.error }, { status: 400 });
  }
  if (!("backup" in body) || body.backup === undefined) {
    return NextResponse.json({ error: "缺少 backup 字段" }, { status: 400 });
  }

  try {
    const preview = previewJsonRestore(body.backup);
    if (!preview.ok) {
      return NextResponse.json({ error: preview.error }, { status: 400 });
    }
    return NextResponse.json(preview.data);
  } catch (err) {
    console.error("[backups/restore/preview] JSON 恢复预览失败:", err);
    return NextResponse.json(
      { error: "校验 JSON 备份失败，请查看服务端日志" },
      { status: 500 },
    );
  }
}
