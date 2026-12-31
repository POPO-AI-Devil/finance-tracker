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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,23,42,0.26)] backdrop-blur-[4px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-modal-title"
    >
      <div
        ref={dialogRef}
        className="lp-glass-overlay rounded-[var(--lp-radius-lg)] w-full max-w-md overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[var(--lp-hairline)] flex items-center justify-between">
          <h3 id="batch-modal-title" className="text-[16px] font-semibold text-[var(--lp-ink-primary)]">
            {isDelete ? `批量删除${entityLabel}` : `批量修改${entityLabel}分类`}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            disabled={executing}
            aria-label="关闭弹窗"
            className="w-7 h-7 rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface-hover)] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--lp-danger-fg)]"
            >
              {error}
            </div>
          )}

          {loadingPreview ? (
            <div className="py-6 text-center text-sm text-[var(--lp-ink-secondary)]">
              正在预览受影响的记录...
            </div>
          ) : preview ? (
            <>
              <div
                className={`rounded-[var(--lp-radius-md)] p-4 space-y-2 text-[13px] ${
                  isDelete
                    ? "bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)]"
                    : "bg-[var(--lp-accent-soft)] text-[var(--lp-ink-primary)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">受影响条数</span>
                  <span className="font-bold lp-tabular">{preview.affectedCount} 条</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span>涉及金额合计</span>
                  <span className="font-semibold lp-tabular">
                    {formatCentsToYuan(preview.totalAmountCents)}
                  </span>
                </div>

                {preview.action === "updateCategory" ? (
                  <div className="pt-2 border-t border-[var(--lp-hairline)] text-xs space-y-1">
                    <div>
                      目标分类：<span className="font-semibold">{preview.targetCategoryName}</span>
                    </div>
                    <div className="text-[var(--lp-ink-secondary)]">
                      其中 {preview.changedCount} 条将变更为新分类，{preview.unchangedCount} 条已是该分类
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-[var(--lp-danger-fg)]/15 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>删除操作将在单个事务中执行，提交后不可恢复</span>
                    </div>
                    {preview.chargeCount > 0 && (
                      <div>
                        将同时级联删除 {preview.chargeCount} 条关联扣款历史记录
                      </div>
                    )}
                  </div>
                )}
              </div>

              {isDelete && (
                <label className="flex items-start gap-2.5 p-3 rounded-[var(--lp-radius-sm)] border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] cursor-pointer text-xs text-[var(--lp-ink-primary)]">
                  <input
                    type="checkbox"
                    checked={deleteConfirmed}
                    onChange={(e) =>
                      setConfirmedPreviewKey(e.target.checked ? previewKey : null)
                    }
                    disabled={executing}
                    className="mt-0.5 accent-[var(--lp-danger-fg)]"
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

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--lp-hairline)]">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              disabled={executing}
              className="h-9 px-3.5 text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-sm)] disabled:opacity-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={!canConfirm}
              className={`h-9 px-4 text-[13px] font-medium rounded-[var(--lp-radius-sm)] disabled:opacity-50 cursor-pointer ${
                isDelete
                  ? "text-white bg-[var(--lp-danger-fg)] hover:bg-[#991b1b]"
                  : "lp-btn-primary"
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
