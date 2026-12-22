"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Keyboard, X } from "lucide-react";
import { matchGlobalShortcut, SHORTCUT_HELP_ITEMS } from "@/lib/shortcuts";
import { useDialogAccessibility } from "./useDialogAccessibility";

export const OPEN_NEW_PURCHASE_EVENT = "finance:open-new-purchase";
export const OPEN_NEW_SUBSCRIPTION_EVENT = "finance:open-new-subscription";
export const TOGGLE_SHORTCUT_HELP_EVENT = "finance:toggle-shortcut-help";

export function KeyboardShortcuts() {
  const router = useRouter();
  const pathname = usePathname();
  const [helpOpen, setHelpOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useDialogAccessibility(helpOpen, {
    dialogRef,
    initialFocusRef: closeBtnRef,
    onClose: () => setHelpOpen(false),
  });

  useEffect(() => {
    function handleToggleHelp() {
      setHelpOpen((prev) => !prev);
    }

    window.addEventListener(TOGGLE_SHORTCUT_HELP_EVENT, handleToggleHelp);
    return () => {
      window.removeEventListener(TOGGLE_SHORTCUT_HELP_EVENT, handleToggleHelp);
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const hasOpenModal =
        helpOpen ||
        document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

      const action = matchGlobalShortcut(event, { hasOpenModal, helpOpen });
      if (!action) return;

      switch (action) {
        case "openHelp":
          event.preventDefault();
          setHelpOpen(true);
          break;
        case "closeHelp":
          event.preventDefault();
          setHelpOpen(false);
          break;
        case "closeModal":
          if (helpOpen) {
            event.preventDefault();
            setHelpOpen(false);
          }
          break;
        case "newPurchase":
          event.preventDefault();
          if (pathname === "/purchases") {
            window.dispatchEvent(new CustomEvent(OPEN_NEW_PURCHASE_EVENT));
          } else {
            router.push("/purchases?new=1");
          }
          break;
        case "newSubscription":
          event.preventDefault();
          if (pathname === "/subscriptions") {
            window.dispatchEvent(new CustomEvent(OPEN_NEW_SUBSCRIPTION_EVENT));
          } else {
            router.push("/subscriptions?new=1");
          }
          break;
        case "focusSearch": {
          event.preventDefault();
          const searchEl = document.querySelector<HTMLElement>(
            '[data-shortcut-search="true"]',
          );
          if (searchEl) {
            searchEl.focus();
            if (searchEl instanceof HTMLInputElement) {
              searchEl.select();
            }
          } else {
            router.push("/purchases?focus=search");
          }
          break;
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [helpOpen, pathname, router]);

  if (!helpOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-help-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-indigo-600" />
            <h2 id="shortcut-help-title" className="text-base font-semibold text-slate-900">
              键盘快捷键
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={() => setHelpOpen(false)}
            aria-label="关闭快捷键帮助"
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-3">
          <p className="text-xs text-slate-500">
            当焦点位于输入框、下拉框或编辑区域时，单键快捷键会自动暂停以避免误触。
          </p>
          <ul className="divide-y divide-slate-100">
            {SHORTCUT_HELP_ITEMS.map((item) => (
              <li
                key={item.description}
                className="py-2.5 flex items-center justify-between gap-4 text-sm"
              >
                <span className="text-slate-700">{item.description}</span>
                <span className="inline-flex items-center gap-1 shrink-0">
                  {item.keys.map((keyLabel) => (
                    <kbd
                      key={keyLabel}
                      className="px-2 py-0.5 text-xs font-mono font-medium bg-slate-100 border border-slate-300 rounded text-slate-700 shadow-2xs"
                    >
                      {keyLabel}
                    </kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <div className="pt-2 flex justify-end border-t border-slate-100">
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              知道了 (Esc)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
