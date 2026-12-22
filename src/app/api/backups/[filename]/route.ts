import { NextResponse } from "next/server";
import { resolveSafeSnapshotPath } from "@/lib/backup";
import { openSqliteSnapshotForStreaming } from "@/lib/fs-security";

export const dynamic = "force-dynamic";

const STREAM_CHUNK_BYTES = 64 * 1024;

export async function GET(
  _request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  const resolvedPath = resolveSafeSnapshotPath(filename);
  if (!resolvedPath) {
    return NextResponse.json({ error: "无效的快照文件名" }, { status: 400 });
  }

  let opened: Awaited<ReturnType<typeof openSqliteSnapshotForStreaming>>;
  try {
    opened = await openSqliteSnapshotForStreaming(resolvedPath);
  } catch (err) {
    console.error("[backups/download] 打开快照文件失败:", err);
    return NextResponse.json({ error: "读取快照文件失败" }, { status: 500 });
  }

  if (!opened.ok) {
    return NextResponse.json({ error: opened.error }, { status: opened.status });
  }

  const { handle, size } = opened;
  let position = 0;
  let closed = false;

  const closeHandle = async () => {
    if (closed) return;
    closed = true;
    await handle.close().catch(() => undefined);
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
        const { bytesRead } = await handle.read(buf, 0, STREAM_CHUNK_BYTES, position);
        if (bytesRead === 0) {
          await closeHandle();
          controller.close();
          return;
        }
        position += bytesRead;
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, bytesRead));
      } catch (err) {
        await closeHandle();
        controller.error(err);
      }
    },
    async cancel() {
      await closeHandle();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(size),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
