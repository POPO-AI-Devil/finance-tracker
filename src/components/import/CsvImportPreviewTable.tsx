"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Copy, Info } from "lucide-react";
import { cycleLabel, formatCentsToYuan, formatOriginalAmount } from "@/lib/finance";
import type { CsvImportPreviewResult, CsvPreviewRow } from "@/lib/import/preview";
import type { CsvRowStatus } from "@/lib/import/rows";

type StatusFilter = "all" | CsvRowStatus;
const PAGE_SIZE = 50;

function statusBadge(status: CsvRowStatus) {
  if (status === "ready") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3" />
        可导入
      </span>
    );
  }
  if (status === "duplicate") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
        <Copy className="w-3 h-3" />
        疑似重复
      </span>
    );
  }
  if (status === "refund") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200">
        <Info className="w-3 h-3" />
        退款跳过
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
      <AlertCircle className="w-3 h-3" />
      有错误
    </span>
  );
}

function formatPreviewAmount(row: CsvPreviewRow): string {
  if (row.amountCents === null) return row.rawAmount || "—";
  const cny = formatCentsToYuan(row.amountCents);
  if (row.currency !== "CNY" && row.originalAmountCents !== null) {
    return `${cny} (${row.currency} ${formatOriginalAmount(row.originalAmountCents, row.currency)})`;
  }
  return cny;
}

export function CsvImportPreviewTable({
  preview,
  forceImportSet,
  forceImportAllDuplicates,
  onToggleForceRow,
  onToggleAllDuplicates,
}: {
  preview: CsvImportPreviewResult;
  forceImportSet: Set<number>;
  forceImportAllDuplicates: boolean;
  onToggleForceRow: (rowNumber: number) => void;
  onToggleAllDuplicates: (checked: boolean) => void;
}) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [refundPage, setRefundPage] = useState(1);

  const duplicateRows = preview.rows.filter((r) => r.status === "duplicate");
  const allDuplicatesChecked =
    preview.summary.duplicateCount > 0 &&
    (forceImportAllDuplicates ||
      (!preview.rowsTruncated && duplicateRows.every((r) => forceImportSet.has(r.rowNumber))));

  const showFullErrorList = filter === "error" && preview.rowsTruncated;
  const previewByRowNumber = new Map(preview.rows.map((r) => [r.rowNumber, r]));

  const filtered =
    filter === "all" ? preview.rows : preview.rows.filter((r) => r.status === filter);
  const totalItems = showFullErrorList ? preview.errorRows.length : filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageRows = showFullErrorList
    ? []
    : filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pageErrors = showFullErrorList
    ? preview.errorRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
    : [];

  const refundTotalPages = Math.max(1, Math.ceil(preview.refundRows.length / PAGE_SIZE));
  const safeRefundPage = Math.min(refundPage, refundTotalPages);
  const pageRefunds = preview.refundRows.slice(
    (safeRefundPage - 1) * PAGE_SIZE,
    safeRefundPage * PAGE_SIZE,
  );

  return (
    <div className="space-y-4">
      {preview.rowsTruncated && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-2.5 text-xs text-amber-900">
          文件共 {preview.summary.totalRows} 行，明细表格仅预览前 {preview.previewRowLimit} 行；上方各状态总数与「有错误」列表均基于全部 {preview.summary.totalRows} 行统计。
        </div>
      )}

      {/* Separate Refund Notice */}
      {preview.summary.refundCount > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-sky-900">
            <div className="flex items-center gap-2">
              <Info className="w-4 h-4 text-sky-600 shrink-0" />
              <span>
                检测到 {preview.summary.refundCount} 条负数金额记录（视为退款，默认跳过不导入）
                {preview.summary.refundCount > preview.refundRows.length
                  ? `，下表仅列出前 ${preview.refundRows.length} 条：`
                  : "："}
              </span>
            </div>
            {refundTotalPages > 1 && (
              <div className="flex items-center gap-2 font-normal text-sky-800">
                <button
                  type="button"
                  disabled={safeRefundPage <= 1}
                  onClick={() => setRefundPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-0.5 rounded border border-sky-200 bg-white disabled:opacity-40"
                >
                  上一页
                </button>
                <span>
                  {safeRefundPage}/{refundTotalPages}
                </span>
                <button
                  type="button"
                  disabled={safeRefundPage >= refundTotalPages}
                  onClick={() => setRefundPage((p) => Math.min(refundTotalPages, p + 1))}
                  className="px-2 py-0.5 rounded border border-sky-200 bg-white disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            )}
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-sky-100 rounded-lg bg-white border border-sky-200/70 px-3 text-xs">
            {pageRefunds.map((item) => (
              <div key={item.rowNumber} className="py-1.5 flex items-center justify-between gap-3">
                <span className="text-slate-700 truncate">
                  第 {item.rowNumber} 行 · {item.name || "(未命名)"}
                  {item.date ? ` · ${item.date}` : ""}
                </span>
                <span className="font-mono font-medium text-sky-700 shrink-0">{item.rawAmount}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Pills + Bulk Duplicate Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ["all", preview.rowsTruncated ? `前 ${preview.rows.length} 行 (共 ${preview.summary.totalRows})` : `全部 (${preview.summary.totalRows})`],
              ["ready", `可导入 (${preview.summary.readyCount})`],
              ["duplicate", `疑似重复 (${preview.summary.duplicateCount})`],
              ["refund", `退款 (${preview.summary.refundCount})`],
              ["error", `有错误 (${preview.summary.errorCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key);
                setPage(1);
              }}
              className={`px-3 py-1 rounded-full font-medium border transition-colors ${
                filter === key
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {preview.summary.duplicateCount > 0 && (
          <label className="inline-flex items-center gap-2 text-xs text-amber-800 cursor-pointer">
            <input
              type="checkbox"
              checked={allDuplicatesChecked}
              onChange={(e) => onToggleAllDuplicates(e.target.checked)}
              className="rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
            />
            <span>全部强制导入疑似重复（{preview.summary.duplicateCount} 条）</span>
          </label>
        )}
      </div>

      {/* Rows Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-3 font-medium w-14">行号</th>
              <th className="py-2.5 px-3 font-medium w-36">状态</th>
              <th className="py-2.5 px-3 font-medium">名称</th>
              <th className="py-2.5 px-3 font-medium whitespace-nowrap">金额</th>
              <th className="py-2.5 px-3 font-medium whitespace-nowrap">日期</th>
              <th className="py-2.5 px-3 font-medium whitespace-nowrap">分类</th>
              <th className="py-2.5 px-3 font-medium">校验说明</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {totalItems === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  当前筛选条件下没有数据行
                </td>
              </tr>
            ) : showFullErrorList ? (
              pageErrors.map((errItem) => {
                const detail = previewByRowNumber.get(errItem.rowNumber);
                return (
                  <tr key={errItem.rowNumber} className="hover:bg-slate-50/70 align-top">
                    <td className="py-2.5 px-3 font-mono text-slate-500">#{errItem.rowNumber}</td>
                    <td className="py-2.5 px-3">{statusBadge("error")}</td>
                    <td className="py-2.5 px-3 text-slate-800 font-medium max-w-48 break-words">
                      {detail ? detail.name || <span className="text-slate-400">(空)</span> : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {detail ? formatPreviewAmount(detail) : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {detail?.date || "—"}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {detail ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {detail.resolvedCategoryName}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2.5 px-3 max-w-72">
                      <span className="text-rose-700">{errItem.reason}</span>
                    </td>
                  </tr>
                );
              })
            ) : (
              pageRows.map((row) => {
                const rowForced = forceImportAllDuplicates || forceImportSet.has(row.rowNumber);
                return (
                  <tr key={row.rowNumber} className="hover:bg-slate-50/70 align-top">
                    <td className="py-2.5 px-3 font-mono text-slate-500">#{row.rowNumber}</td>
                    <td className="py-2.5 px-3 space-y-1">
                      <div>{statusBadge(row.status)}</div>
                      {row.status === "duplicate" && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rowForced}
                            disabled={forceImportAllDuplicates && preview.rowsTruncated}
                            onChange={() => onToggleForceRow(row.rowNumber)}
                            className="rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>强制导入</span>
                        </label>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-800 font-medium max-w-48 break-words">
                      {row.name || <span className="text-slate-400">(空)</span>}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {formatPreviewAmount(row)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {row.date || "—"}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {row.resolvedCategoryName}
                        {row.categoryResolution === "create" && " (新建)"}
                        {row.categoryResolution === "fallback" && row.rawCategory && " (归入其他)"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 max-w-72">
                      {row.status === "error" && (
                        <span className="text-rose-700">{row.error}</span>
                      )}
                      {row.status === "duplicate" && (
                        <span className="text-amber-700">
                          {rowForced
                            ? "已勾选强制导入（将作为新记录写入）"
                            : `疑似重复（已有记录 #${row.duplicateMatch?.id}），默认跳过`}
                        </span>
                      )}
                      {row.status === "refund" && (
                        <span className="text-sky-700">负数金额视为退款，默认跳过不导入</span>
                      )}
                      {row.status === "ready" && (
                        <span className="text-emerald-700">
                          {row.billingCycle
                            ? `校验通过（${cycleLabel(row.billingCycle, row.intervalMonths)} · 下次 ${row.nextBillingDate}）`
                            : "校验通过"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>
            第 {safePage} / {totalPages} 页（共 {totalItems} 行）
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              上一页
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              下一页
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
