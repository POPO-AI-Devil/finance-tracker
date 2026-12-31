import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import { APP_NAV_ITEMS, AppShell, isNavItemActive } from "./AppShell";
import { CategoryBadge } from "./CategoryBadge";

describe("AppShell and CategoryBadge", () => {
  beforeEach(() => {
    mockPathname = "/";
  });

  it("computes active navigation state accurately for root and nested routes", () => {
    expect(isNavItemActive("/", "/")).toBe(true);
    expect(isNavItemActive("/purchases", "/")).toBe(false);
    expect(isNavItemActive("/purchases", "/purchases")).toBe(true);
    expect(isNavItemActive("/purchases/123", "/purchases")).toBe(true);
    expect(isNavItemActive("/subscriptions", "/calendar")).toBe(false);
    expect(APP_NAV_ITEMS.map((item) => item.label)).toEqual([
      "总览",
      "购物流水",
      "订阅管理",
      "续费日历",
      "年度汇总",
    ]);
  });

  it("renders 64px topbar with elongated nav capsule, liquid glass indicator, theme switcher, and no duplicate quick-add CTA", () => {
    mockPathname = "/";
    const html = renderToStaticMarkup(
      React.createElement(
        AppShell,
        { dbPath: "./data/finance.db", dueSoonCount: 3 },
        React.createElement("div", null, "主内容区"),
      ),
    );

    expect(html).toContain("简账");
    expect(html).toContain("CNY");
    expect(html).toContain("h-16");
    expect(html).toContain("h-[44px]");
    expect(html).toContain("h-[36px] min-w-[96px] px-5");
    expect(html).toContain("text-[14px]");
    expect(html).toContain('data-nav-liquid-indicator="true"');
    expect(html).toContain("lp-nav-liquid-indicator");
    expect(html).toContain("总览");
    expect(html).toContain("购物流水");
    expect(html).toContain("订阅管理");
    expect(html).toContain("续费日历");
    expect(html).toContain("年度汇总");
    // Topbar must NOT render global "+ 记一笔" (page headers own primary CTAs)
    expect(html).not.toContain("记一笔");
    expect(html).toContain('aria-label="快速搜索流水"');
    expect(html).toContain('title="快速搜索流水"');
    expect(html).toContain('aria-label="切换外观主题"');
    expect(html).toContain('aria-label="切换至晨曦冰雾主题"');
    expect(html).toContain('aria-label="切换至钛金流光主题"');
    expect(html).toContain('href="/settings"');
    expect(html).toContain("7 天内有 3 项订阅提醒");
    expect(html).toContain("本机离线存储 · ./data/finance.db · 整数分精确记账 (CNY ¥)");
    expect(html).toContain("主内容区");
    expect(html).not.toContain("<aside");
    expect(html).not.toContain('aria-label="键盘快捷键"');
    expect(html).not.toContain("键盘快捷键");
    expect(html).not.toContain("快捷键");
    expect(html).not.toContain("Shift+N");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("(/)");
    expect(html).not.toContain("(?)");
  });

  it("hides reminder dot when dueSoonCount is 0 and marks settings active on /settings", () => {
    mockPathname = "/settings";
    const html = renderToStaticMarkup(
      React.createElement(
        AppShell,
        { dbPath: "./data/finance.db", dueSoonCount: 0 },
        React.createElement("div", null, "设置内容"),
      ),
    );

    expect(html).not.toContain("项订阅提醒");
    expect(html).toContain('href="/settings"');
    expect(html).toContain('aria-current="page"');
  });

  it("uses 100% full-width fluid layout and fixed desktop viewport frame without narrow max-w cap", () => {
    mockPathname = "/";
    const html = renderToStaticMarkup(
      React.createElement(
        AppShell,
        { dbPath: "./data/finance.db", dueSoonCount: 0 },
        React.createElement("div", null, "内容"),
      ),
    );

    expect(html).not.toContain("max-w-[1360px]");
    expect(html).not.toContain("max-w-7xl");
    expect(html).toContain('data-app-shell-frame="fixed"');
    expect(html).toContain("lg:h-screen");
    expect(html).toContain("lg:overflow-hidden");
    expect(html).toContain("w-full px-6 flex-1 min-h-0 flex flex-col");
    expect(html).toContain("flex-1 min-w-0 min-h-0 flex flex-col py-4");
    expect(html).toContain("shrink-0 py-3 border-t");
  });

  it("renders CategoryBadge as borderless soft-dot pill", () => {
    const html = renderToStaticMarkup(
      React.createElement(CategoryBadge, { name: "数码", color: "#3b82f6" }),
    );
    expect(html).toContain("数码");
    expect(html).toContain("background-color:#3b82f6");
    expect(html).toContain("rounded-full");
  });
});
