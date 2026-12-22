import { NextResponse } from "next/server";
import { CsvInputError } from "@/lib/import/decode";
import { previewCsvImport } from "@/lib/import/preview";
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

  try {
    const preview = previewCsvImport(parsed.data.options);
    return NextResponse.json(preview);
  } catch (err) {
    if (err instanceof CsvInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[import/csv/preview] 解析 CSV 失败:", err);
    return NextResponse.json({ error: "解析 CSV 失败，请查看服务端日志" }, { status: 500 });
  }
}
