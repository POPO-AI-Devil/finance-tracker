import { NextResponse } from "next/server";
import { BackupLockBusyError } from "@/lib/backup";
import { CsvInputError } from "@/lib/import/decode";
import { executeCsvImport } from "@/lib/import/execute";
import { parseCsvImportRequestBody } from "@/lib/import/request";
import {
  getCsvImportMaxBytes,
  guardWriteRequest,
  readJsonBodyWithLimit,
} from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, getCsvImportMaxBytes());
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }

  const parsed = parseCsvImportRequestBody(bodyRes.data);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  if (!parsed.data.confirm) {
    return NextResponse.json(
      { error: "导入操作需要明确确认参数 confirm: true" },
      { status: 400 },
    );
  }

  try {
    const result = await executeCsvImport({
      ...parsed.data.options,
      confirm: true,
      skipErrorRows: parsed.data.skipErrorRows,
    });
    if (!result.ok) {
      return NextResponse.json(result, { status: 422 });
    }
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof BackupLockBusyError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof CsvInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[import/csv] CSV 导入失败:", err);
    return NextResponse.json({ error: "CSV 导入失败，请查看服务端日志" }, { status: 500 });
  }
}
