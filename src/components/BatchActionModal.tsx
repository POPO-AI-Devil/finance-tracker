"use client";

import { useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { BatchPreviewResult } from "@/lib/batch";
import { formatCentsToYuan } from "@/lib/finance";
import { useDialogAccessibility } from "./useDialogAccessibility";

function BatchActionModalContent({
  entityLabel,
  preview,
  loadingPreview,
  executing,
  error,
  onCancel,
  onConfirm,
}: {
  entityLabel: string;
  preview: BatchPreviewResult | null;
  loadingPreview: boolean;
  executing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [confirmedPreviewKey, setConfirmedPreviewKey] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useDialogAccessibility(true, {
    dialogRef,
    initialFocusRef: cancelBtnRef,
    onClose: onCancel,
    disabled: executing,
  });

  const isDelete = preview?.action === "delete";
  const previewKey = preview
    ? `${preview.action}-${preview.affectedCount}-${preview.totalAmountCents}`
    : null;
  const deleteConfirmed = previewKey !== null && confirmedPreviewKey === previewKey;
  const canConfirm =
    !loadingPreview &&
    !executing &&
    Boolean(preview) &&
    (!isDelete || deleteConfirmed);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-modal-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 id="batch-modal-title" className="text-base font-semibold text-slate-900">
            {isDelete ? `批量删除${entityLabel}` : `批量修改${entityLabel}分类`}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            disabled={executing}
            aria-label="关闭弹窗"
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              {error}
            </div>
          )}

          {loadingPreview ? (
            <div className="py-6 text-center text-sm text-slate-500">
              正在预览受影响的记录...
            </div>
          ) : preview ? (
            <>
              <div
                className={`rounded-lg border p-4 space-y-2 text-sm ${
                  isDelete
                    ? "bg-rose-50/70 border-rose-200 text-rose-950"
                    : "bg-indigo-50/70 border-indigo-200 text-indigo-950"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">受影响条数</span>
                  <span className="font-bold tabular-nums">{preview.affectedCount} 条</span>
                </div>
                <div className="flex items-center justify-between text-xs opacity-90">
                  <span>涉及金额合计</span>
                  <span className="font-semibold tabular-nums">
                    {formatCentsToYuan(preview.totalAmountCents)}
                  </span>
                </div>

                {preview.action === "updateCategory" ? (
                  <div className="pt-2 border-t border-indigo-200/70 text-xs space-y-1">
                    <div>
                      目标分类：<span className="font-semibold">{preview.targetCategoryName}</span>
                    </div>
                    <div className="text-indigo-800">
                      其中 {preview.changedCount} 条将变更为新分类，{preview.unchangedCount} 条已是该分类
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-rose-200/70 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-rose-800">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>删除操作将在单个事务中执行，提交后不可恢复</span>
                    </div>
                    {preview.chargeCount > 0 && (
                      <div className="text-rose-700">
                        将同时级联删除 {preview.chargeCount} 条关联扣款历史记录
                      </div>
                    )}
                  </div>
                )}
              </div>

              {isDelete && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={deleteConfirmed}
                    onChange={(e) =>
                      setConfirmedPreviewKey(e.target.checked ? previewKey : null)
                    }
                    disabled={executing}
                    className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                  />
                  <span>
                    二次确认：我已核对受影响的 {preview.affectedCount} 条{entityLabel}
                    {preview.chargeCount > 0 ? `及 ${preview.chargeCount} 条扣款历史` : ""}
                    ，确认永久删除
                  </span>
                </label>
              )}
            </>
          ) : null}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              disabled={executing}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={!canConfirm}
              className={`px-4 py-2 text-sm font-medium text-white rounded-lg disabled:opacity-50 ${
                isDelete
                  ? "bg-rose-600 hover:bg-rose-700"
                  : "bg-indigo-600 hover:bg-indigo-700"
              }`}
            >
              {executing ? "处理中..." : isDelete ? "确认永久删除" : "确认修改"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BatchActionModal({
  open,
  entityLabel,
  preview,
  loadingPreview,
  executing,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  entityLabel: string;
  preview: BatchPreviewResult | null;
  loadingPreview: boolean;
  executing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <BatchActionModalContent
      entityLabel={entityLabel}
      preview={preview}
      loadingPreview={loadingPreview}
      executing={executing}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
