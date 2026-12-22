"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  CalendarDays,
  Keyboard,
  LayoutDashboard,
  Repeat,
  Settings,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import {
  KeyboardShortcuts,
  TOGGLE_SHORTCUT_HELP_EVENT,
} from "./KeyboardShortcuts";

const NAV_ITEMS = [
  { href: "/", label: "统计看板", icon: LayoutDashboard },
  { href: "/annual", label: "年度汇总", icon: BarChart3 },
  { href: "/purchases", label: "购物记录", icon: ShoppingBag },
  { href: "/subscriptions", label: "订阅管理", icon: Repeat },
  { href: "/calendar", label: "续费日历", icon: CalendarDays },
  { href: "/settings", label: "分类与设置", icon: Settings },
];

export function AppShell({
  children,
  dbPath,
}: {
  children: React.ReactNode;
  dbPath: string;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <aside className="w-64 shrink-0 border-r border-slate-200 bg-white">
        <div className="sticky top-0 h-screen overflow-y-auto">
          <div className="min-h-full flex flex-col justify-between gap-4">
            <div>
          <div className="px-6 py-5 border-b border-slate-100 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-base text-slate-900 leading-tight">
                个人记账本
              </div>
              <div className="text-xs text-slate-500">Finance Tracker · CNY</div>
            </div>
          </div>

          <nav className="p-3 space-y-1" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      isActive ? "text-indigo-600" : "text-slate-400"
                    }`}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

            <div className="px-3 mb-14 space-y-2.5">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent(TOGGLE_SHORTCUT_HELP_EVENT))}
                className="w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5 text-slate-400" />
                  <span>快捷键帮助</span>
                </span>
                <kbd className="px-1.5 py-0.5 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-500">
                  ?
                </kbd>
              </button>

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200/80 text-xs text-slate-500 space-y-1">
                <div className="font-medium text-slate-700">本机离线存储</div>
                <div className="truncate" title={dbPath}>
                  数据文件: {dbPath}
                </div>
                <div>金额精度: 整数分 · CNY (¥)</div>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <div className="max-w-7xl mx-auto px-8 py-7">{children}</div>
      </main>
      <KeyboardShortcuts />
    </div>
  );
}
