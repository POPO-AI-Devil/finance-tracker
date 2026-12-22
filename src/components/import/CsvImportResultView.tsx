"use client";

import { AlertTriangle, CheckCircle2, ShieldCheck } from "lucide-react";
import type { CsvImportExecuteResult } from "@/lib/import/execute";
import type { CsvImportPreviewResult } from "@/lib/import/preview";

export function CsvImportResultView({
  preview,
  forceCount,
  skipErrorRows,
  executing,
  result,
  onBack,
  onConfirmExecute,
  onReset,
}: {
  preview: CsvImportPreviewResult;
  forceCount: number;
  skipErrorRows: boolean;
  executing: boolean;
  result: CsvImportExecuteResult | null;
  onBack: () => void;
  onConfirmExecute: () => void;
  onReset: () => void;
}) {
  if (!result) {
    const plannedImportCount = preview.summary.readyCount + forceCount;
    const duplicateSkipped = preview.summary.duplicateCount - forceCount;
    const toCreateCategories = preview.unmatchedCategories.filter((c) => c.action === "create");

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900">确认导入明细</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg bg-white border border-slate-200 p-3">
              <div className="text-slate-500">即将导入（{preview.targetType === "subscription" ? "订阅" : "购物记录"}）</div>
              <div className="text-lg font-bold text-emerald-700 mt-0.5">{plannedImportCount} 条</div>
              {forceCount > 0 && (
                <div className="text-[11px] text-amber-700 mt-0.5">含强制导入疑似重复 {forceCount} 条</div>
              )}
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-3">
              <div className="text-slate-500">将跳过</div>
              <div className="text-lg font-bold text-slate-800 mt-0.5">
                {duplicateSkipped + preview.summary.refundCount + (skipErrorRows ? preview.summary.errorCount : 0)} 条
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                重复 {duplicateSkipped} · 退款 {preview.summary.refundCount}
                {skipErrorRows && preview.summary.errorCount > 0 ? ` · 错误 ${preview.summary.errorCount}` : ""}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-3">
              <div className="text-slate-500">错误行</div>
              <div
                className={`text-lg font-bold mt-0.5 ${
                  preview.summary.errorCount > 0 && !skipErrorRows ? "text-rose-700" : "text-slate-800"
                }`}
              >
                {preview.summary.errorCount} 条
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {preview.summary.errorCount === 0
                  ? "无校验错误"
                  : skipErrorRows
                    ? "已勾选跳过错误行"
                    : "未跳过，执行时将整体回滚"}
              </div>
            </div>
          </div>

          {toCreateCategories.length > 0 && (
            <div className="text-slate-700">
              将新建分类：
              <span className="font-medium ml-1">
                {toCreateCategories.map((c) => `「${c.name}」`).join("、")}
              </span>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-lg bg-white border border-slate-200 p-3 text-slate-600">
            <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span>
              导入前系统将自动创建一份 SQLite 备份快照，并在单个数据库事务中写入；任何一行失败都会整体回滚，不会产生部分导入。
            </span>
          </div>

          {preview.summary.errorCount > 0 && !skipErrorRows && (
            <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 p-3 text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                当前存在 {preview.summary.errorCount} 条校验错误，直接执行导入将触发事务回滚并展示失败原因；你也可以返回上一步修改列映射或勾选「跳过错误行」。
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={executing}
            onClick={onBack}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50"
          >
            返回上一步
          </button>
          <button
            type="button"
            disabled={executing}
            onClick={onConfirmExecute}
            className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            {executing ? "备份并导入中..." : "确认并执行导入"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        className={`rounded-xl border p-5 space-y-4 ${
          result.ok
            ? "border-emerald-200 bg-emerald-50/50"
            : "border-rose-200 bg-rose-50/60"
        }`}
      >
        <div className="flex items-start gap-3">
          {result.ok ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900">
              {result.ok
                ? "CSV 导入完成"
                : result.rolledBack
                  ? "导入失败，已整体回滚"
                  : "导入失败"}
            </h3>
            {result.error && <p className="text-xs text-rose-700">{result.error}</p>}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg bg-white border border-slate-200 p-3">
            <div className="text-slate-500">成功导入</div>
            <div className="text-lg font-bold text-emerald-700 mt-0.5">{result.importedCount} 条</div>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 p-3">
            <div className="text-slate-500">跳过记录</div>
            <div className="text-lg font-bold text-slate-800 mt-0.5">{result.skippedCount} 条</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              重复 {result.duplicateSkippedCount} · 退款 {result.refundSkippedCount}
              {result.errorSkippedCount > 0 ? ` · 忽略错误 ${result.errorSkippedCount}` : ""}
            </div>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 p-3">
            <div className="text-slate-500">失败记录</div>
            <div className="text-lg font-bold text-rose-700 mt-0.5">{result.failedCount} 条</div>
          </div>
        </div>

        {result.createdCategories.length > 0 && (
          <div className="text-xs text-slate-700">
            本次新建分类：{result.createdCategories.map((c) => `「${c.name}」`).join("、")}
          </div>
        )}

        {result.preImportSnapshot && (
          <div className="text-xs text-slate-600">
            导入前备份快照：
            <code className="ml-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-800">
              {result.preImportSnapshot.filename}
            </code>
          </div>
        )}

        {result.failures.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-rose-900">失败明细与原因：</div>
            <div className="max-h-48 overflow-y-auto rounded-lg bg-white border border-rose-200 divide-y divide-rose-100 text-xs">
              {result.failures.map((item) => (
                <div key={`${item.rowNumber}-${item.name}`} className="px-3 py-2 flex items-start justify-between gap-3">
                  <span className="font-medium text-slate-800 shrink-0">
                    第 {item.rowNumber} 行 · {item.name}
                  </span>
                  <span className="text-rose-700 text-right">{item.reason}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-3">
        {!result.ok && (
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50"
          >
            返回修改映射
          </button>
        )}
        <button
          type="button"
          onClick={onReset}
          className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700"
        >
          {result.ok ? "继续导入其他 CSV" : "重新上传文件"}
        </button>
      </div>
    </div>
  );
}
