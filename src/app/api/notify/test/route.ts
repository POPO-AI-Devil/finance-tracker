import { NextResponse } from "next/server";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { sendTestNotification, type NotifyChannel, type NotifySettingsPatch } from "@/lib/notify";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

const VALID_CHANNELS = new Set<NotifyChannel>(["ntfy", "telegram", "email"]);

export async function POST(request: Request) {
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

  const body = bodyRes.data as Record<string, unknown>;
  if (typeof body.channel !== "string" || !VALID_CHANNELS.has(body.channel as NotifyChannel)) {
    return NextResponse.json(
      { error: "通知渠道无效，必须为 ntfy、telegram 或 email" },
      { status: 400 },
    );
  }
  const channel = body.channel as NotifyChannel;

  if (
    body.config !== undefined &&
    (!body.config || typeof body.config !== "object" || Array.isArray(body.config))
  ) {
    return NextResponse.json({ error: "config 字段必须为对象" }, { status: 400 });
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
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    log: result.log,
  });
}
