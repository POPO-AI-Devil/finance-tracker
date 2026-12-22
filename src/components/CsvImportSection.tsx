"use client";

import { useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { validateCsvFileMeta, validateCsvHeaderBytes } from "@/lib/file-validation";
import type { CsvEncodingOption } from "@/lib/import/decode";
import type { CsvImportExecuteResult } from "@/lib/import/execute";
import {
  preserveColumnMappingForHeaders,
  type ColumnMapping,
  type GenericCsvField,
} from "@/lib/import/mapping";
import type { CsvImportPreviewResult } from "@/lib/import/preview";
import type { CategoryAction } from "@/lib/import/rows";
import { CsvImportMappingPanel } from "./import/CsvImportMappingPanel";
import { CsvImportPreviewTable } from "./import/CsvImportPreviewTable";
import { CsvImportResultView } from "./import/CsvImportResultView";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

function mappingsEqual(a: ColumnMapping, b: ColumnMapping): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<GenericCsvField>;
  for (const key of keys) {
    if ((a[key] ?? undefined) !== (b[key] ?? undefined)) {
      return false;
    }
  }
  return true;
}

export function CsvImportSection({
  maxImportBytes,
  onDataImported,
}: {
  maxImportBytes: number;
  onDataImported: () => Promise<void> | void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [filename, setFilename] = useState("");
  const [csvBase64, setCsvBase64] = useState("");
  const [encoding, setEncoding] = useState<CsvEncodingOption>("auto");
  const [columnMapping, setColumnMapping] = useState<ColumnMapping | undefined>(undefined);
  const [categoryActions, setCategoryActions] = useState<Map<string, CategoryAction>>(() => new Map());
  const [forceImportRows, setForceImportRows] = useState<number[]>([]);
  const [forceImportAllDuplicates, setForceImportAllDuplicates] = useState(false);
  const [skipErrorRows, setSkipErrorRows] = useState(false);

  const [preview, setPreview] = useState<CsvImportPreviewResult | null>(null);
  const [result, setResult] = useState<CsvImportExecuteResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const forceImportSet = new Set(forceImportRows);

  function resetAll() {
    setStep(1);
    setFilename("");
    setCsvBase64("");
    setEncoding("auto");
    setColumnMapping(undefined);
    setCategoryActions(new Map());
    setForceImportRows([]);
    setForceImportAllDuplicates(false);
    setSkipErrorRows(false);
    setPreview(null);
    setResult(null);
    setError(null);
  }

  async function fetchPreviewPayload(params: {
    base64: string;
    nextEncoding: CsvEncodingOption;
    nextMapping?: ColumnMapping;
    nextCategoryActions: Map<string, CategoryAction>;
    nextForceRows: number[];
    nextForceAll: boolean;
  }): Promise<CsvImportPreviewResult> {
    const bodyStr = JSON.stringify({
      csvBase64: params.base64,
      encoding: params.nextEncoding,
      ...(params.nextMapping !== undefined ? { columnMapping: params.nextMapping } : {}),
      categoryActions: Object.fromEntries(params.nextCategoryActions),
      forceImportRows: params.nextForceRows,
      forceImportAllDuplicates: params.nextForceAll,
    });
    if (new Blob([bodyStr]).size > maxImportBytes) {
      throw new Error(`上传请求体超过上限（${formatBytes(maxImportBytes)}），请拆分 CSV 文件后重试`);
    }

    const res = await fetch("/api/import/csv/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyStr,
    });
    const payload = (await res.json()) as CsvImportPreviewResult & { error?: string };
    if (!res.ok) {
      throw new Error(payload.error ?? "解析 CSV 失败");
    }
    return payload;
  }

  async function requestPreview(params: {
    base64: string;
    nextEncoding: CsvEncodingOption;
    nextMapping?: ColumnMapping;
    nextCategoryActions: Map<string, CategoryAction>;
    nextForceRows: number[];
    nextForceAll: boolean;
  }) {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchPreviewPayload(params);
      setPreview(payload);
      setColumnMapping(payload.sourceType === "generic" ? payload.columnMapping : undefined);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "解析 CSV 失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setError(null);
    setResult(null);
    setForceImportRows([]);
    setForceImportAllDuplicates(false);
    setCategoryActions(new Map());
    setSkipErrorRows(false);

    const metaError = validateCsvFileMeta(file, maxImportBytes);
    if (metaError) {
      setError(metaError);
      return;
    }

    const headBuffer = await file.slice(0, 8192).arrayBuffer();
    const headerError = validateCsvHeaderBytes(new Uint8Array(headBuffer));
    if (headerError) {
      setError(headerError);
      return;
    }

    const buffer = await file.arrayBuffer();
    if (new Uint8Array(buffer).includes(0x00)) {
      setError("文件校验失败：检测到 NUL 空字节，请上传纯文本 CSV 文件");
      return;
    }
    const base64 = arrayBufferToBase64(buffer);
    setFilename(file.name);
    setCsvBase64(base64);
    await requestPreview({
      base64,
      nextEncoding: encoding,
      nextMapping: undefined,
      nextCategoryActions: new Map(),
      nextForceRows: [],
      nextForceAll: false,
    });
  }

  async function handleStep1EncodingChange(nextEncoding: CsvEncodingOption) {
    setEncoding(nextEncoding);
    if (!csvBase64 || step !== 1) return;
    await requestPreview({
      base64: csvBase64,
      nextEncoding,
      nextMapping: undefined,
      nextCategoryActions: categoryActions,
      nextForceRows: forceImportRows,
      nextForceAll: forceImportAllDuplicates,
    });
  }

  async function handleStep2EncodingChange(nextEncoding: CsvEncodingOption) {
    if (!csvBase64) return;
    setLoading(true);
    setError(null);
    try {
      const initialPayload = await fetchPreviewPayload({
        base64: csvBase64,
        nextEncoding,
        nextMapping: undefined,
        nextCategoryActions: categoryActions,
        nextForceRows: [],
        nextForceAll: false,
      });

      let finalPayload = initialPayload;
      if (
        initialPayload.sourceType === "generic" &&
        preview?.sourceType === "generic" &&
        columnMapping
      ) {
        const preserved = preserveColumnMappingForHeaders({
          prevMapping: columnMapping,
          prevHeaders: preview.headers,
          nextHeaders: initialPayload.headers,
          guessedMapping: initialPayload.columnMapping,
        });
        if (!mappingsEqual(preserved, initialPayload.columnMapping)) {
          finalPayload = await fetchPreviewPayload({
            base64: csvBase64,
            nextEncoding,
            nextMapping: preserved,
            nextCategoryActions: categoryActions,
            nextForceRows: [],
            nextForceAll: false,
          });
        }
      }

      setEncoding(nextEncoding);
      setForceImportRows([]);
      setForceImportAllDuplicates(false);
      setPreview(finalPayload);
      setColumnMapping(
        finalPayload.sourceType === "generic" ? finalPayload.columnMapping : undefined,
      );
    } catch (err) {
      // Keep prior valid encoding, preview, and columnMapping intact on decode failure.
      setError(err instanceof Error ? err.message : "切换编码解析失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleMappingChange(field: GenericCsvField, colIndex: number | null) {
    if (!preview || !csvBase64) return;
    const nextMapping: ColumnMapping = {
      ...(columnMapping ?? preview.columnMapping),
      [field]: colIndex,
    };
    setColumnMapping(nextMapping);
    setForceImportRows([]);
    setForceImportAllDuplicates(false);
    await requestPreview({
      base64: csvBase64,
      nextEncoding: encoding,
      nextMapping,
      nextCategoryActions: categoryActions,
      nextForceRows: [],
      nextForceAll: false,
    });
  }

  async function handleCategoryActionChange(catName: string, action: CategoryAction) {
    if (!csvBase64) return;
    const nextActions = new Map(categoryActions);
    nextActions.set(catName, action);
    setCategoryActions(nextActions);
    await requestPreview({
      base64: csvBase64,
      nextEncoding: encoding,
      nextMapping: columnMapping,
      nextCategoryActions: nextActions,
      nextForceRows: forceImportRows,
      nextForceAll: forceImportAllDuplicates,
    });
  }

  async function handleBulkCategoryAction(action: CategoryAction) {
    if (!preview || !csvBase64) return;
    const nextActions = new Map(categoryActions);
    for (const cat of preview.unmatchedCategories) {
      if (action === "create" && !cat.validForCreate) continue;
      nextActions.set(cat.name, action);
    }
    setCategoryActions(nextActions);
    await requestPreview({
      base64: csvBase64,
      nextEncoding: encoding,
      nextMapping: columnMapping,
      nextCategoryActions: nextActions,
      nextForceRows: forceImportRows,
      nextForceAll: forceImportAllDuplicates,
    });
  }

  function handleToggleForceRow(rowNumber: number) {
    setForceImportAllDuplicates(false);
    setForceImportRows((prev) =>
      prev.includes(rowNumber) ? prev.filter((n) => n !== rowNumber) : [...prev, rowNumber],
    );
  }

  function handleToggleAllDuplicates(checked: boolean) {
    if (!preview) return;
    setForceImportAllDuplicates(checked);
    if (!checked) {
      setForceImportRows([]);
      return;
    }
    setForceImportRows(
      preview.rowsTruncated
        ? []
        : preview.rows.filter((r) => r.status === "duplicate").map((r) => r.rowNumber),
    );
  }

  async function handleConfirmExecute() {
    if (!csvBase64) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await fetch("/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          csvBase64,
          encoding,
          ...(columnMapping !== undefined ? { columnMapping } : {}),
          categoryActions: Object.fromEntries(categoryActions),
          forceImportRows,
          forceImportAllDuplicates,
          skipErrorRows,
        }),
      });
      const payload = (await res.json()) as CsvImportExecuteResult & { error?: string };
      if (typeof payload.rolledBack === "boolean") {
        setResult(payload);
        if (payload.ok) {
          await Promise.resolve(onDataImported());
        }
        return;
      }
      throw new Error(payload.error ?? "CSV 导入失败");
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV 导入失败");
    } finally {
      setExecuting(false);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">导入 CSV 数据</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            支持自动识别本工具导出的购物/订阅 CSV，或手动映射通用 CSV；支持 UTF-8（含 BOM）与 GBK 编码，请求体上限 {formatBytes(maxImportBytes)}。
          </p>
        </div>

        <ol className="flex items-center gap-2 text-xs">
          {[
            { num: 1, label: "1. 上传 CSV" },
            { num: 2, label: "2. 预览和列映射" },
            { num: 3, label: "3. 确认导入" },
          ].map((item) => (
            <li
              key={item.num}
              className={`px-2.5 py-1 rounded-full font-medium border ${
                step === item.num
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : step > item.num
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-50 text-slate-500 border-slate-200"
              }`}
            >
              {item.label}
            </li>
          ))}
        </ol>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Step 1: Upload CSV */}
      {step === 1 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-8 text-center space-y-4">
          <div className="flex justify-center">
            <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer disabled:opacity-50">
              <Upload className="w-4 h-4" />
              <span>{loading ? "解析中..." : "选择 CSV 文件"}</span>
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={loading}
                onChange={handleSelectFile}
                className="sr-only"
              />
            </label>
          </div>
          {filename && (
            <div className="text-xs text-slate-600">
              当前已加载文件：<span className="font-mono text-slate-800">{filename}</span>（切换下方编码将自动重试解析）
            </div>
          )}
          <div className="flex justify-center">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600">
              <span>编码识别：</span>
              <select
                aria-label="上传前编码选项"
                value={encoding}
                disabled={loading}
                onChange={(e) => handleStep1EncodingChange(e.target.value as CsvEncodingOption)}
                className="h-8 px-2.5 rounded-md border border-slate-300 bg-white text-slate-800 text-xs"
              >
                <option value="auto">自动检测（UTF-8 / GBK）</option>
                <option value="utf-8">UTF-8</option>
                <option value="gbk">GBK</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed">
            支持带引号字段、字段内换行、千分位及 ¥ / $ 金额。负数金额将识别为退款并默认跳过；暂不支持支付宝/微信账单专用格式。
          </p>
        </div>
      )}

      {/* Step 2: Preview & Column Mapping */}
      {step === 2 && preview && (
        <div className="space-y-5">
          <CsvImportMappingPanel
            filename={filename}
            preview={preview}
            encoding={encoding}
            loading={loading}
            onEncodingChange={handleStep2EncodingChange}
            onMappingChange={handleMappingChange}
            onCategoryActionChange={handleCategoryActionChange}
            onBulkCategoryAction={handleBulkCategoryAction}
          />

          <CsvImportPreviewTable
            preview={preview}
            forceImportSet={forceImportSet}
            forceImportAllDuplicates={forceImportAllDuplicates}
            onToggleForceRow={handleToggleForceRow}
            onToggleAllDuplicates={handleToggleAllDuplicates}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-4">
              <button
                type="button"
                disabled={loading}
                onClick={resetAll}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50"
              >
                重新上传
              </button>
              {preview.summary.errorCount > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipErrorRows}
                    onChange={(e) => setSkipErrorRows(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>跳过 {preview.summary.errorCount} 条错误行（仅导入有效行）</span>
                </label>
              )}
            </div>

            <button
              type="button"
              disabled={loading || preview.summary.totalRows === 0}
              onClick={() => {
                setResult(null);
                setError(null);
                setStep(3);
              }}
              className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
            >
              下一步：确认导入
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Confirm & Result */}
      {step === 3 && preview && (
        <CsvImportResultView
          preview={preview}
          forceImportSet={forceImportSet}
          forceImportAllDuplicates={forceImportAllDuplicates}
          skipErrorRows={skipErrorRows}
          executing={executing}
          result={result}
          onBack={() => {
            setResult(null);
            setError(null);
            setStep(2);
          }}
          onConfirmExecute={handleConfirmExecute}
          onReset={resetAll}
        />
      )}
    </section>
  );
}
