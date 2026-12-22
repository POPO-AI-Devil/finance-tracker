import { NextResponse } from "next/server";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { getPublicNotifySettings, updateNotifySettings } from "@/lib/notify";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET() {
  try {
    return NextResponse.json(
      {
        settings: getPublicNotifySettings(),
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error("[notify/settings] 读取配置失败:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "读取推送设置失败" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

async function handleUpdate(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  try {
    const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
    if (!bodyRes.ok) {
      return NextResponse.json(
        { error: bodyRes.error },
        { status: bodyRes.status, headers: NO_STORE_HEADERS },
      );
    }

    if (
      bodyRes.empty ||
      !bodyRes.data ||
      typeof bodyRes.data !== "object" ||
      Array.isArray(bodyRes.data)
    ) {
      return NextResponse.json(
        { error: "请求体必须为 JSON 对象" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const updated = updateNotifySettings(bodyRes.data);
    if (!updated.ok) {
      return NextResponse.json(
        { error: updated.error },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        settings: updated.data,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error("[notify/settings] 保存配置失败:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "保存推送设置失败" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function PUT(request: Request) {
  return handleUpdate(request);
}

export async function PATCH(request: Request) {
  return handleUpdate(request);
}
