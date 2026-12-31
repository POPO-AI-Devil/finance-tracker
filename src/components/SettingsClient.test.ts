import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import nextConfig from "../../next.config";
import type { BudgetRow } from "@/db/schema";
import type { CategoryWithUsage } from "@/lib/queries";
import type { InitialBackupState } from "./BackupRestoreSection";
import type { InitialNotifyState } from "./NotifySettingsSection";
import { resolveSettingsTab, SETTINGS_TABS, SettingsClient } from "./SettingsClient";

function makeCategories(): CategoryWithUsage[] {
  return [
    {
      id: 1,
      name: "数码",
      color: "#3b82f6",
      isPreset: true,
      isProtected: false,
      sortOrder: 1,
      purchaseCount: 5,
      subscriptionCount: 1,
    },
    {
      id: 2,
      name: "其他",
      color: "#64748b",
      isPreset: true,
      isProtected: true,
      sortOrder: 99,
      purchaseCount: 2,
      subscriptionCount: 0,
    },
  ];
}

function makeBudgets(): BudgetRow[] {
  return [
    {
      id: 1,
      budgetKey: "default:total",
      categoryId: null,
      month: null,
      amountCents: 800000,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
}

function makeBackupState(): InitialBackupState {
  return {
    snapshots: [
      {
        filename: "finance-backup-20261019-090001.db",
        createdAt: "2026-10-19T01:00:01.000Z",
        sizeBytes: 184320,
        verified: true,
        status: "valid",
        integrityOk: true,
        counts: { categories: 7, purchases: 12, subscriptions: 4 },
      },
    ],
    backupsDir: "./data/backups",
    autoBackupEnabled: true,
    keepCount: 14,
    jsonMaxBytes: 10 * 1024 * 1024,
  };
}

function makeNotifyState(): InitialNotifyState {
  return {
    settings: {
      timeZone: "Asia/Shanghai",
      schedulerDisabledByEnv: false,
      rules: {
        leadDays: [7, 3, 1],
        trialEnabled: true,
        sendTime: "09:00",
      },
      ntfy: {
        enabled: true,
        serverUrl: "https://ntfy.sh",
        topic: "finance-demo",
        tokenConfigured: true,
        tokenUnreadable: false,
        tokenDisplay: "已设置",
      },
      telegram: {
        enabled: false,
        chatId: "",
        botTokenConfigured: false,
        botTokenUnreadable: false,
        botTokenDisplay: "未设置",
      },
      email: {
        enabled: false,
        host: "",
        port: 587,
        user: "",
        from: "",
        to: "",
        passwordConfigured: false,
        passwordUnreadable: false,
        passwordDisplay: "未设置",
      },
      envOverrides: {
        leadDays: false,
        trialEnabled: false,
        sendTime: false,
        ntfyEnabled: false,
        ntfyServerUrl: false,
        ntfyTopic: false,
        ntfyToken: false,
        telegramEnabled: false,
        telegramBotToken: false,
        telegramChatId: false,
        emailEnabled: false,
        emailHost: false,
        emailPort: false,
        emailUser: false,
        emailPassword: false,
        emailFrom: false,
        emailTo: false,
      },
    },
    logs: [],
  };
}

describe("SettingsClient", () => {
  it("resolves URL tab aliases and #budgets hash cleanly", () => {
    expect(SETTINGS_TABS.map((t) => t.id)).toEqual([
      "categories",
      "import",
      "notify",
      "backup",
      "appearance",
    ]);
    expect(resolveSettingsTab(undefined)).toBe("categories");
    expect(resolveSettingsTab("categories")).toBe("categories");
    expect(resolveSettingsTab("budgets")).toBe("categories");
    expect(resolveSettingsTab("import")).toBe("import");
    expect(resolveSettingsTab("import-export")).toBe("import");
    expect(resolveSettingsTab("notify")).toBe("notify");
    expect(resolveSettingsTab("backup")).toBe("backup");
    expect(resolveSettingsTab("storage")).toBe("backup");
    expect(resolveSettingsTab("appearance")).toBe("appearance");
    expect(resolveSettingsTab("theme")).toBe("appearance");
    expect(resolveSettingsTab(null, "#budgets")).toBe("categories");
    expect(resolveSettingsTab("unknown")).toBe("categories");
  });

  it("renders 5-tab split layout with active tab marked aria-current and appearance theme preview cards", () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsClient, {
        initialTab: "categories",
        initialCategories: makeCategories(),
        initialBudgets: makeBudgets(),
        dbPath: "./data/finance.db",
        initialBackupState: makeBackupState(),
        initialNotifyState: makeNotifyState(),
      }),
    );

    expect(html).toContain("分类与设置");
    expect(html).toContain('aria-label="设置分组"');
    expect(html).toContain("分类与预算");
    expect(html).toContain("导入与导出");
    expect(html).toContain("提醒推送");
    expect(html).toContain("备份与存储");
    expect(html).toContain("外观与主题");
    expect(html).toContain("晨曦冰雾");
    expect(html).toContain("钛金流光");
    expect(html).toContain("Aurora Frost");
    expect(html).toContain("Titanium Mist");
    expect(html).toContain("消费分类管理");
    expect(html).toContain("月度预算设置");
    expect(html).toContain("每月沿用默认值");
    expect(html).toContain("指定月份覆盖");
    expect(html).toContain("3 步 CSV 批量导入向导");
    expect(html).toContain("提醒推送调度");
    expect(html).toContain("本地 SQLite 存储与快照恢复");
    expect(html).toContain("./data/finance.db");
    expect(html).toContain("finance-backup-20261019-090001.db");
    expect(html).toContain('data-settings-scroll-pane="true"');
    expect(html).toContain("flex-1 min-w-0 min-h-0 lg:overflow-y-auto");
    expect(html).toContain("table-fixed");
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);
  });

  it("activates requested initialTab for direct URL ?tab= navigation", () => {
    const notifyHtml = renderToStaticMarkup(
      React.createElement(SettingsClient, {
        initialTab: "notify",
        initialCategories: makeCategories(),
        initialBudgets: makeBudgets(),
        dbPath: "./data/finance.db",
        initialBackupState: makeBackupState(),
        initialNotifyState: makeNotifyState(),
      }),
    );

    expect(notifyHtml).toMatch(/aria-current="page"[^>]*>提醒推送</);
    expect(notifyHtml).toContain("ntfy");
    expect(notifyHtml).toContain("Telegram Bot");
    expect(notifyHtml).toContain("邮件（SMTP）");
  });

  it("configures /favicon.ico rewrite to /icon.svg in next.config.ts", async () => {
    const rewrites = await nextConfig.rewrites?.();
    expect(Array.isArray(rewrites)).toBe(true);
    const list = Array.isArray(rewrites) ? rewrites : [];
    expect(list).toContainEqual({
      source: "/favicon.ico",
      destination: "/icon.svg",
    });
  });
});
