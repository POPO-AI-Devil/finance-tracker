"use client";

import { useId, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useDialogAccessibility } from "./useDialogAccessibility";

function useIsMounted(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "确认删除",
  cancelLabel = "取消",
  loading = false,
  onConfirm,
  onCancel,
  portal = true,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Render inside document.body via createPortal so it layers cleanly above FloatingDrawer (z-50). Defaults to true. */
  portal?: boolean;
}) {
  const isMounted = useIsMounted();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useDialogAccessibility(open, {
    dialogRef,
    initialFocusRef: cancelBtnRef,
    onClose: onCancel,
    disabled: loading,
  });

  if (!open) return null;

  const modalTree = (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(15,23,42,0.28)] backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="bg-[var(--lp-elevated)] rounded-[var(--lp-radius-lg)] border border-[var(--lp-hairline-strong)] lp-shadow-float w-full max-w-md p-6 space-y-4"
      >
        <h3
          id={titleId}
          className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--lp-ink-primary)]"
        >
          {title}
        </h3>
        <p className="text-[13.5px] text-[var(--lp-ink-secondary)] leading-relaxed">
          {description}
        </p>
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="h-9 px-3.5 text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className="h-9 px-3.5 text-[13px] font-medium text-white bg-[var(--lp-danger-fg)] hover:bg-[#991b1b] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            {loading ? "处理中..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  if (!portal) {
    return modalTree;
  }

  if (!isMounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(modalTree, document.body);
}
