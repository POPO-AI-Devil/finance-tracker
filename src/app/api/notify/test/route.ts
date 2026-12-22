import { NextResponse } from "next/server";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import {
  consumeNotifyTestRateLimit,
  sendTestNotification,
  type NotifyChannel,
  type NotifySettingsPatch,
} from "@/lib/notify";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

const VALID_CHANNELS = new Set<NotifyChannel>(["ntfy", "telegram", "email"]);
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const limit = consumeNotifyTestRateLimit();
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: "测试请求过于频繁，请稍后再试" },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(limit.retryAfterSeconds),
        },
      },
    );
  }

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

    const body = bodyRes.data as Record<string, unknown>;
    if (typeof body.channel !== "string" || !VALID_CHANNELS.has(body.channel as NotifyChannel)) {
      return NextResponse.json(
        { error: "通知渠道无效，必须为 ntfy、telegram 或 email" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const channel = body.channel as NotifyChannel;

    if (
      body.config !== undefined &&
      (!body.config || typeof body.config !== "object" || Array.isArray(body.config))
    ) {
      return NextResponse.json(
        { error: "config 字段必须为对象" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const overrideConfig = body.config as NotifySettingsPatch[NotifyChannel] | undefined;
    const result = await sendTestNotification(channel, { overrideConfig });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: result.error,
          ...(result.log ? { log: result.log } : {}),
        },
        { status: result.status, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        log: result.log,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error("[notify/test] 发送测试通知失败:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { ok: false, error: "发送测试通知失败，请稍后重试" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
