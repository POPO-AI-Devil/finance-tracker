"use client";

import {
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useDialogAccessibility } from "../useDialogAccessibility";

export interface FloatingDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Width in pixels (number) or CSS length string. Defaults to 420px. */
  width?: number | string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  closeDisabled?: boolean;
  closeLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
  /** Render inside document.body via createPortal to prevent parent clipping. Defaults to true. */
  portal?: boolean;
}

export function resolveDrawerWidth(width: number | string = 420): string {
  if (typeof width === "number") {
    return `${Math.max(280, Math.round(width))}px`;
  }
  const trimmed = width.trim();
  return trimmed.length > 0 ? trimmed : "420px";
}

function useIsMounted(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

export function FloatingDrawer({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  children,
  footer,
  width = 420,
  initialFocusRef,
  closeDisabled = false,
  closeLabel = "关闭抽屉",
  ariaLabelledBy,
  className = "",
  portal = true,
}: FloatingDrawerProps) {
  const isMounted = useIsMounted();
  const generatedId = useId();
  const titleId = ariaLabelledBy ?? `lp-drawer-title-${generatedId}`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useDialogAccessibility(open, {
    dialogRef,
    initialFocusRef: initialFocusRef ?? closeBtnRef,
    onClose,
    disabled: closeDisabled,
  });

  useEffect(() => {
    if (!open || typeof document === "undefined") {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const resolvedWidth = resolveDrawerWidth(width);

  const drawerTree = (
    <>
      <div
        className="fixed inset-0 z-40 bg-[rgba(15,23,42,0.18)] transition-opacity duration-200"
        aria-hidden="true"
        onClick={() => {
          if (!closeDisabled) {
            onClose();
          }
        }}
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          width: resolvedWidth,
          maxWidth: "calc(100vw - 24px)",
        }}
        className={`fixed top-3 right-3 bottom-3 z-50 flex flex-col overflow-hidden rounded-[var(--lp-radius-lg)] bg-[var(--lp-elevated)] lp-shadow-float ${className}`.trim()}
      >
        <div className="shrink-0 flex items-start justify-between gap-3 px-[22px] pt-[18px] pb-[14px] border-b border-[var(--lp-hairline)]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2
                id={titleId}
                className="text-[16px] font-semibold leading-snug tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0"
              >
                {title}
              </h2>
              {headerExtra}
            </div>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            disabled={closeDisabled}
            onClick={onClose}
            aria-label={closeLabel}
            className="w-7 h-7 rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] inline-flex items-center justify-center shrink-0 transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-[22px] py-[18px]">
          {children}
        </div>

        {footer && (
          <div className="shrink-0 px-[22px] py-3.5 border-t border-[var(--lp-hairline)] flex items-center justify-end gap-2 bg-[var(--lp-elevated)]">
            {footer}
          </div>
        )}
      </div>
    </>
  );

  if (!portal) {
    return drawerTree;
  }

  if (!isMounted || typeof document === "undefined") {
    return null;
  }

  return createPortal(drawerTree, document.body);
}
