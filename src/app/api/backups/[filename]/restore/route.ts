import {
  BackupLockBusyError,
  isValidSnapshotFilename,
  MAX_SMALL_BODY_BYTES,
  readJsonBodyWithLimit,
  restoreSnapshot,
  SnapshotNotFoundError,
  SnapshotRestoreError,
  toPublicSnapshotInfo,
} from "@/lib/backup";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";

export async function POST(request: Request, context: { params: Promise<{ filename: string }> }) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;
  const { filename } = await context.params;
  const body = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!body.ok) return Response.json({ error: body.error }, { status: body.status });
  if (!isValidSnapshotFilename(filename) || !body.data || typeof body.data !== "object" ||
      !("confirm" in body.data) || body.data.confirm !== true) {
    return Response.json({ error: "快照文件名无效或未确认恢复" }, { status: 400 });
  }
  try {
    const result = await restoreSnapshot(filename, body.data.confirm);
    return Response.json({ imported: result.imported, preRestoreSnapshot: toPublicSnapshotInfo(result.preRestoreSnapshot) });
  } catch (error) {
    if (error instanceof BackupLockBusyError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof SnapshotNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof SnapshotRestoreError) {
      return Response.json({ error: error.message }, { status: 500 });
    }
    return serverErrorResponse("backups/restore:snapshot", error, "快照恢复失败，请查看服务端日志");
  }
}
