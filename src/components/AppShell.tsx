"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Plus, Search, Settings, TrendingUp } from "lucide-react";
import {
  KeyboardShortcuts,
  OPEN_NEW_PURCHASE_EVENT,
  TOGGLE_SHORTCUT_HELP_EVENT,
} from "./KeyboardShortcuts";

export const APP_NAV_ITEMS = [
  { href: "/", label: "总览" },
  { href: "/purchases", label: "购物流水" },
  { href: "/subscriptions", label: "订阅管理", hasReminderDot: true },
  { href: "/calendar", label: "续费日历" },
  { href: "/annual", label: "年度汇总" },
] as const;

export function isNavItemActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppShell({
  children,
  dbPath,
  dueSoonCount = 0,
}: {
  children?: React.ReactNode;
  dbPath: string;
  dueSoonCount?: number;
}) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const isSettingsActive = pathname.startsWith("/settings");

  function handleQuickSearch() {
    const searchEl = document.querySelector<HTMLElement>(
      '[data-shortcut-search="true"]',
    );
    if (searchEl) {
      searchEl.focus();
      if (searchEl instanceof HTMLInputElement) {
        searchEl.select();
      }
      return;
    }
    router.push("/purchases?focus=search");
  }

  function handleQuickAdd() {
    if (pathname === "/purchases") {
      window.dispatchEvent(new CustomEvent(OPEN_NEW_PURCHASE_EVENT));
      return;
    }
    router.push("/purchases?new=1");
  }

  function handleToggleShortcutHelp() {
    window.dispatchEvent(new CustomEvent(TOGGLE_SHORTCUT_HELP_EVENT));
  }

  return (
    <div
      data-app-shell-frame="fixed"
      className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)]"
    >
      <div className="w-full px-6 flex-1 min-h-0 flex flex-col">
        <header className="h-14 shrink-0 flex items-center justify-between gap-4 border-b border-[var(--lp-hairline)]">
          <div className="flex items-center gap-5 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-2 font-semibold text-[15px] tracking-[-0.015em] text-[var(--lp-ink-primary)] whitespace-nowrap shrink-0 rounded-[6px]"
            >
              <span
                className="w-[26px] h-[26px] rounded-[7px] bg-[var(--lp-ink-primary)] text-[var(--lp-ink-on-accent)] inline-flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <TrendingUp className="w-3.5 h-3.5 stroke-[2.3]" />
              </span>
              <span>简账</span>
              <span className="text-[11.5px] font-medium text-[var(--lp-ink-muted)] ml-0.5">
                CNY
              </span>
            </Link>

            <nav
              aria-label="主导航"
              className="inline-flex items-center gap-[3px] bg-[var(--lp-surface)] p-[3px] rounded-[var(--lp-radius-md)] overflow-x-auto"
            >
              {APP_NAV_ITEMS.map((item) => {
                const active = isNavItemActive(pathname, item.href);
                const showDot = "hasReminderDot" in item && item.hasReminderDot && dueSoonCount > 0;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`h-[30px] px-3 rounded-[7px] text-[13px] whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-150 ${
                      active
                        ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                        : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                    }`}
                  >
                    <span>{item.label}</span>
                    {showDot && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[var(--lp-warning-fg)] shrink-0"
                        title={`7 天内有 ${dueSoonCount} 项订阅提醒`}
                        aria-label={`7 天内有 ${dueSoonCount} 项订阅提醒`}
                      />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleQuickSearch}
              title="快速搜索流水 (/)"
              aria-label="快速搜索流水"
              className="h-[34px] px-2.5 rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] inline-flex items-center gap-1.5 text-[12.5px] font-medium transition-colors duration-150 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <kbd className="font-mono text-[11px] leading-[1.3] text-[var(--lp-ink-muted)] bg-[var(--lp-canvas)] px-1.5 py-[1px] rounded-[4px]">
                /
              </kbd>
            </button>

            <Link
              href="/settings"
              title="分类与设置"
              aria-label="分类与设置"
              aria-current={isSettingsActive ? "page" : undefined}
              className={`h-[34px] w-[34px] rounded-[var(--lp-radius-sm)] inline-flex items-center justify-center transition-colors duration-150 ${
                isSettingsActive
                  ? "bg-[var(--lp-accent-soft)] text-[var(--lp-accent)]"
                  : "bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
              }`}
            >
              <Settings className="w-[15px] h-[15px]" />
            </Link>

            <button
              type="button"
              onClick={handleToggleShortcutHelp}
              title="键盘快捷键 (?)"
              aria-label="键盘快捷键"
              className="h-[34px] w-[34px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] inline-flex items-center justify-center font-mono text-[12.5px] font-semibold transition-colors duration-150 cursor-pointer"
            >
              ?
            </button>

            <button
              type="button"
              onClick={handleQuickAdd}
              className="h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] text-[var(--lp-ink-on-accent)] text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" />
              <span>记一笔</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 min-h-0 flex flex-col py-4">{children}</main>

        <footer className="shrink-0 py-3 border-t border-[var(--lp-hairline)] flex flex-wrap lg:flex-nowrap items-center justify-between gap-3 text-xs text-[var(--lp-ink-muted)]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate" title={dbPath}>
              本机离线存储 · {dbPath} · 整数分精确记账 (CNY ¥)
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline">
              快捷键 <span className="font-mono text-[var(--lp-ink-secondary)]">N</span> 记一笔 ·{" "}
              <span className="font-mono text-[var(--lp-ink-secondary)]">Shift+N</span> 新订阅 ·{" "}
              <span className="font-mono text-[var(--lp-ink-secondary)]">/</span> 搜索
            </span>
            <button
              type="button"
              onClick={handleToggleShortcutHelp}
              className="inline-flex items-center gap-1 text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] transition-colors cursor-pointer"
            >
              <span>快捷键</span>
              <kbd className="font-mono text-[11px] bg-[var(--lp-surface)] px-1.5 py-[1px] rounded-[4px] text-[var(--lp-ink-primary)]">
                ?
              </kbd>
            </button>
          </div>
        </footer>
      </div>

      <KeyboardShortcuts />
    </div>
  );
}
