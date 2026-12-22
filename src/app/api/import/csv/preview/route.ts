import { NextResponse } from "next/server";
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
    const message = err instanceof Error ? err.message : "解析 CSV 失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
