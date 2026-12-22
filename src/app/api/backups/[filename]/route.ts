import fs from "node:fs";
import { NextResponse } from "next/server";
import { resolveSafeSnapshotPath } from "@/lib/backup";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  const resolvedPath = resolveSafeSnapshotPath(filename);
  if (!resolvedPath) {
    return NextResponse.json({ error: "无效的快照文件名" }, { status: 400 });
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolvedPath);
  } catch {
    return NextResponse.json({ error: "快照文件不存在" }, { status: 404 });
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    return NextResponse.json({ error: "快照文件不存在" }, { status: 404 });
  }

  const buffer = await fs.promises.readFile(resolvedPath);
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(buffer.byteLength),
      "Cache-Control": "no-store",
    },
  });
}
