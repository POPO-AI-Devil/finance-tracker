export type GlobalShortcutAction =
  | "newPurchase"
  | "newSubscription"
  | "focusSearch"
  | "openHelp"
  | "closeHelp"
  | "closeModal";

export interface ShortcutTargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export interface ShortcutEventLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  target: ShortcutTargetLike | EventTarget | null;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
]);

/**
 * Returns true when focus is inside a text/form input control or editable region
 * where single-key global shortcuts must not fire.
 */
export function isEditableTarget(target: ShortcutTargetLike | EventTarget | null): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  const el = target as ShortcutTargetLike;
  if (el.isContentEditable) {
    return true;
  }
  if (typeof el.closest === "function") {
    if (el.closest('[contenteditable="true"], [contenteditable=""]')) {
      return true;
    }
  }
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (tag === "INPUT") {
    const inputType = typeof el.type === "string" ? el.type.toLowerCase() : "text";
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

export function matchGlobalShortcut(
  event: ShortcutEventLike,
  options: { hasOpenModal: boolean; helpOpen?: boolean },
): GlobalShortcutAction | null {
  if (event.isComposing) {
    return null;
  }

  if (event.key === "Escape") {
    return options.hasOpenModal ? "closeModal" : null;
  }

  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }

  if (isEditableTarget(event.target)) {
    return null;
  }

  if (event.key === "?") {
    if (options.helpOpen) {
      return "closeHelp";
    }
    return options.hasOpenModal ? null : "openHelp";
  }

  if (options.hasOpenModal) {
    return null;
  }

  if (event.key === "/" && !event.shiftKey) {
    return "focusSearch";
  }

  if (event.key === "N" || event.key === "n") {
    return event.shiftKey ? "newSubscription" : "newPurchase";
  }

  return null;
}

export const SHORTCUT_HELP_ITEMS: ReadonlyArray<{
  keys: string[];
  description: string;
}> = [
  { keys: ["N"], description: "新建购物记录（当前页直接打开或跳转打开）" },
  { keys: ["Shift", "N"], description: "新建订阅（当前页直接打开或跳转打开）" },
  { keys: ["/"], description: "聚焦当前列表的搜索框" },
  { keys: ["Esc"], description: "关闭当前打开的弹窗" },
  { keys: ["?"], description: "打开 / 关闭此快捷键帮助" },
];
