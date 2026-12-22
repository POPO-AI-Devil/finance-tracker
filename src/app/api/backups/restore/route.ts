import { NextResponse } from "next/server";
import {
  assertAllowedKeys,
  BackupLockBusyError,
  getJsonMaxBytes,
  readJsonBodyWithLimit,
  restoreValidatedJsonBackup,
  toPublicSnapshotInfo,
  validateJsonBackup,
} from "@/lib/backup";
import { guardWriteRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

const RESTORE_BODY_KEYS: ReadonlySet<string> = new Set(["confirm", "backup"]);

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
  const keysCheck = assertAllowedKeys(body, RESTORE_BODY_KEYS, "恢复请求体");
  if (!keysCheck.ok) {
    return NextResponse.json({ error: keysCheck.error }, { status: 400 });
  }
  if (body.confirm !== true) {
    return NextResponse.json(
      { error: "恢复操作需要明确确认参数 confirm: true" },
      { status: 400 },
    );
  }

  if (!("backup" in body) || body.backup === undefined) {
    return NextResponse.json({ error: "缺少 backup 字段" }, { status: 400 });
  }

  const validated = validateJsonBackup(body.backup);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  try {
    const result = await restoreValidatedJsonBackup(validated.data, { confirm: true });
    return NextResponse.json({
      ok: true,
      preRestoreSnapshot: toPublicSnapshotInfo(result.preRestoreSnapshot),
      imported: result.imported,
      replaced: result.replaced,
      importedSettingsCount: result.importedSettingsCount,
      importedBudgetsCount: result.importedBudgetsCount,
      notifyCredentialChannels: result.notifyCredentialChannels,
    });
  } catch (err) {
    if (err instanceof BackupLockBusyError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("[backups/restore] 从 JSON 恢复数据失败:", err);
    return NextResponse.json(
      { error: "从 JSON 恢复数据失败，请查看服务端日志" },
      { status: 500 },
    );
  }
}
