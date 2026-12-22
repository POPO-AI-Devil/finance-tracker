import { NextResponse } from "next/server";
import {
  BackupLockBusyError,
  createSnapshot,
  getBackupKeepCount,
  getJsonMaxBytes,
  getDisplayBackupsDir,
  isAutoBackupEnabled,
  listSnapshots,
  MAX_SMALL_BODY_BYTES,
  readJsonBodyWithLimit,
  toPublicSnapshotInfo,
} from "@/lib/backup";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshots = listSnapshots().map(toPublicSnapshotInfo);
    return NextResponse.json({
      snapshots,
      backupsDir: getDisplayBackupsDir(),
      autoBackupEnabled: isAutoBackupEnabled(),
      keepCount: getBackupKeepCount(),
      jsonMaxBytes: getJsonMaxBytes(),
    });
  } catch (err) {
    return serverErrorResponse("backups:get", err, "加载快照列表失败，请查看服务端日志");
  }
}

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }

  if (
    !bodyRes.empty &&
    (!bodyRes.data || typeof bodyRes.data !== "object" || Array.isArray(bodyRes.data))
  ) {
    return NextResponse.json({ error: "请求体格式无效" }, { status: 400 });
  }

  try {
    const result = await createSnapshot();
    return NextResponse.json(
      {
        snapshot: toPublicSnapshotInfo(result.snapshot),
        verification: result.verification,
        prunedCount: result.prunedFilenames.length,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof BackupLockBusyError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return serverErrorResponse("backups:post", err, "创建数据库快照失败，请查看服务端日志");
  }
}
