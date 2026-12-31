"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { CATEGORY_COLOR_SWATCHES } from "@/db/presets";
import type { BudgetRow } from "@/db/schema";
import type { NotifyChannel } from "@/lib/notify/types";
import type { CategoryWithUsage } from "@/lib/queries";
import { DEFAULT_CSV_IMPORT_MAX_MB } from "@/lib/request-guard";
import { BackupRestoreSection, type InitialBackupState } from "./BackupRestoreSection";
import { BudgetSettingsSection } from "./BudgetSettingsSection";
import { CategoryBadge } from "./CategoryBadge";
import { ConfirmModal } from "./ConfirmModal";
import { CsvImportSection } from "./CsvImportSection";
import { NotifySettingsSection, type InitialNotifyState } from "./NotifySettingsSection";

export type SettingsTab = "categories" | "import" | "notify" | "backup";

export const SETTINGS_TABS: ReadonlyArray<{
  id: SettingsTab;
  label: string;
}> = [
  { id: "categories", label: "分类与预算" },
  { id: "import", label: "导入与导出" },
  { id: "notify", label: "提醒推送" },
  { id: "backup", label: "备份与存储" },
];

export function resolveSettingsTab(
  tab?: string | null,
  hash?: string | null,
): SettingsTab {
  const normalizedTab = (tab ?? "").trim().toLowerCase();
  if (
    normalizedTab === "import" ||
    normalizedTab === "import-export" ||
    normalizedTab === "export"
  ) {
    return "import";
  }
  if (normalizedTab === "notify" || normalizedTab === "notifications") {
    return "notify";
  }
  if (
    normalizedTab === "backup" ||
    normalizedTab === "backups" ||
    normalizedTab === "storage"
  ) {
    return "backup";
  }
  if (
    normalizedTab === "categories" ||
    normalizedTab === "budgets" ||
    normalizedTab === "cat-budget"
  ) {
    return "categories";
  }
  const normalizedHash = (hash ?? "").trim().toLowerCase();
  if (normalizedHash === "#budgets") {
    return "categories";
  }
  return "categories";
}

export function SettingsClient({
  initialTab = "categories",
  initialCategories,
  initialBudgets,
  dbPath,
  initialBackupState,
  initialNotifyState,
  csvImportMaxBytes = DEFAULT_CSV_IMPORT_MAX_MB * 1024 * 1024,
}: {
  initialTab?: SettingsTab;
  initialCategories: CategoryWithUsage[];
  initialBudgets: BudgetRow[];
  dbPath: string;
  initialBackupState: InitialBackupState;
  initialNotifyState: InitialNotifyState;
  csvImportMaxBytes?: number;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [categories, setCategories] = useState<CategoryWithUsage[]>(initialCategories);
  const [budgets, setBudgets] = useState<BudgetRow[]>(initialBudgets);
  const [budgetsRevision, setBudgetsRevision] = useState(0);
  const [name, setName] = useState("");
  const [color, setColor] = useState(CATEGORY_COLOR_SWATCHES[0]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<CategoryWithUsage | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notifyRefreshKey, setNotifyRefreshKey] = useState(0);
  const [restoredCredentialChannels, setRestoredCredentialChannels] = useState<NotifyChannel[]>([]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get("tab");
    const hash = window.location.hash;

    if (hash === "#budgets" || rawTab?.toLowerCase() === "budgets") {
      requestAnimationFrame(() => {
        document.getElementById("budgets")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    const syncFromUrl = () => {
      const nextParams = new URLSearchParams(window.location.search);
      setActiveTab(resolveSettingsTab(nextParams.get("tab"), window.location.hash));
    };
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("hashchange", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("hashchange", syncFromUrl);
    };
  }, []);

  function handleTabChange(nextTab: SettingsTab) {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("tab", nextTab);
      nextUrl.hash = "";
      window.history.replaceState(null, "", nextUrl.pathname + nextUrl.search);
    }
  }

  async function refreshCategories() {
    const res = await fetch("/api/categories", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("加载分类列表失败");
    }
    const data = (await res.json()) as { categories: CategoryWithUsage[] };
    setCategories(data.categories);
  }

  async function refreshBudgets() {
    const res = await fetch("/api/budgets", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("加载预算配置失败");
    }
    const data = (await res.json()) as { budgets: BudgetRow[] };
    setBudgets(data.budgets);
    setBudgetsRevision((v) => v + 1);
  }

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!name.trim()) {
      setError("请输入分类名称");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), color }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "添加分类失败");
      }
      setNotice(`已添加分类「${name.trim()}」`);
      setName("");
      await refreshCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加分类失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDeleteCategory() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/categories/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const payload = (await res.json()) as {
        error?: string;
        reassignedPurchases?: number;
        reassignedSubscriptions?: number;
      };
      if (!res.ok) {
        throw new Error(payload.error ?? "删除分类失败");
      }
      const movedCount =
        (payload.reassignedPurchases ?? 0) + (payload.reassignedSubscriptions ?? 0);
      setNotice(
        movedCount > 0
          ? `已删除分类「${deleteTarget.name}」，原关联的 ${movedCount} 条记录已归入「其他」`
          : `已删除分类「${deleteTarget.name}」`,
      );
      setDeleteTarget(null);
      await Promise.all([refreshCategories(), refreshBudgets()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除分类失败");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      {/* Compact Page Header */}
      <div className="shrink-0 flex flex-wrap items-baseline justify-between gap-3 pt-1 pb-2 border-b border-[var(--lp-hairline)]">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            分类与设置
          </h1>
          <p className="text-[13px] text-[var(--lp-ink-secondary)]">
            管理消费分类、月度预算、CSV 批量导入导出、提醒推送与本地备份
          </p>
        </div>
      </div>

      {/* 180px Left Secondary Navigation + Right Single Focused Workspace */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-6 lg:gap-7 pt-0.5 lg:overflow-hidden">
        <nav
          aria-label="设置分组"
          className="shrink-0 flex md:flex-col md:w-[180px] gap-1 overflow-x-auto md:overflow-visible pb-1 md:pb-0"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => handleTabChange(tab.id)}
                className={`h-9 px-3 rounded-[var(--lp-radius-sm)] text-[13px] text-left whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                  active
                    ? "bg-[var(--lp-accent-soft)] text-[var(--lp-accent)] font-semibold"
                    : "font-medium text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-surface)] hover:text-[var(--lp-ink-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div
          data-settings-scroll-pane="true"
          className="flex-1 min-w-0 min-h-0 lg:overflow-y-auto pb-2"
        >
          {/* Tab 1: 分类与预算 */}
          <div className={activeTab === "categories" ? "space-y-6" : "hidden"}>
            <section className="space-y-4">
              <div className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-5 space-y-4">
                <div>
                  <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
                    消费分类管理
                  </h2>
                  <p className="text-xs text-[var(--lp-ink-secondary)] mt-1">
                    预置餐饮、日用、数码、服饰、交通、娱乐、其他。删除已使用的分类时，原记录会自动归入「其他」。
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-xs font-medium"
                  >
                    {error}
                  </div>
                )}
                {notice && (
                  <div
                    role="status"
                    className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-3.5 py-2.5 text-xs font-medium"
                  >
                    {notice}
                  </div>
                )}

                <form
                  onSubmit={handleAddCategory}
                  className="flex flex-wrap items-end gap-4 pt-1"
                >
                  <div className="w-60 max-w-full">
                    <label
                      htmlFor="category-name"
                      className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1.5"
                    >
                      新增分类名称
                    </label>
                    <input
                      id="category-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：宠物、医疗、学习…"
                      className="w-full h-9 px-3 text-[13px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
                    />
                  </div>

                  <div>
                    <div className="text-xs font-medium text-[var(--lp-ink-secondary)] mb-1.5">
                      标签颜色
                    </div>
                    <div className="flex items-center gap-2 h-9">
                      {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          aria-label={`选择颜色 ${swatch}`}
                          aria-pressed={color === swatch}
                          onClick={() => setColor(swatch)}
                          className={`w-[22px] h-[22px] rounded-full transition-transform cursor-pointer ${
                            color === swatch
                              ? "ring-2 ring-offset-2 ring-[var(--lp-ink-primary)] scale-110"
                              : "hover:scale-105"
                          }`}
                          style={{ backgroundColor: swatch }}
                        />
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? "添加中…" : "添加分类"}</span>
                  </button>
                </form>
              </div>

              {/* Borderless Category Usage Table */}
              <div className="w-full overflow-x-auto">
                <table className="w-full table-fixed text-left border-collapse">
                  <colgroup>
                    <col className="w-[40%]" />
                    <col />
                    <col className="w-[180px]" />
                  </colgroup>
                  <thead>
                    <tr className="text-xs font-semibold text-[var(--lp-ink-muted)] tracking-[0.01em] border-b border-[var(--lp-hairline-strong)]">
                      <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">分类</th>
                      <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">关联记录</th>
                      <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((cat) => {
                      const totalUsage = cat.purchaseCount + cat.subscriptionCount;
                      return (
                        <tr
                          key={cat.id}
                          className="h-12 border-b border-[var(--lp-hairline)] hover:bg-[var(--lp-surface)] transition-colors duration-150 text-[13px]"
                        >
                          <td className="py-2.5 px-3 text-left align-middle">
                            <div className="flex items-center gap-2 min-w-0">
                              <CategoryBadge name={cat.name} color={cat.color} />
                              {cat.isPreset && (
                                <span className="inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)] whitespace-nowrap shrink-0">
                                  预置
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-left align-middle text-xs text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                            {cat.purchaseCount} 笔购物 · {cat.subscriptionCount} 项订阅
                          </td>
                          <td className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                            {cat.isProtected ? (
                              <span className="inline-flex items-center gap-1 text-xs text-[var(--lp-ink-muted)] whitespace-nowrap">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>默认分类（不可删除）</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(cat)}
                                aria-label={`删除分类 ${cat.name}`}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-danger-fg)] hover:bg-[var(--lp-danger-bg)] whitespace-nowrap transition-colors duration-150 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>删除{totalUsage > 0 ? "并迁移" : ""}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Budget Settings Section */}
            <BudgetSettingsSection
              key={budgetsRevision}
              categories={categories}
              budgets={budgets}
              onBudgetsUpdated={setBudgets}
            />
          </div>

          {/* Tab 2: 导入与导出 */}
          <div className={activeTab === "import" ? "space-y-6" : "hidden"}>
            <section className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-5 space-y-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
                  CSV 数据导出（UTF-8 BOM）
                </h2>
                <span className="text-xs text-[var(--lp-ink-secondary)]">
                  可直接用 Excel 或 Numbers 打开查看
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href="/api/export/purchases"
                  download
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150"
                >
                  <Download className="w-4 h-4 text-[var(--lp-accent)]" aria-hidden="true" />
                  <span>导出全部购物记录 CSV</span>
                </a>
                <a
                  href="/api/export/subscriptions"
                  download
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150"
                >
                  <Download className="w-4 h-4 text-[var(--lp-sub-accent)]" aria-hidden="true" />
                  <span>导出全部订阅管理 CSV</span>
                </a>
              </div>
            </section>

            <CsvImportSection
              maxImportBytes={csvImportMaxBytes}
              onDataImported={async () => {
                await refreshCategories();
                router.refresh();
              }}
            />
          </div>

          {/* Tab 3: 提醒推送 */}
          <div className={activeTab === "notify" ? "space-y-6" : "hidden"}>
            <NotifySettingsSection
              initialState={initialNotifyState}
              refreshKey={notifyRefreshKey}
              restoredCredentialChannels={restoredCredentialChannels}
            />
          </div>

          {/* Tab 4: 备份与存储 */}
          <div className={activeTab === "backup" ? "space-y-6" : "hidden"}>
            <BackupRestoreSection
              dbPath={dbPath}
              initialState={initialBackupState}
              onDataRestored={async (meta) => {
                setRestoredCredentialChannels(meta?.notifyCredentialChannels ?? []);
                setNotifyRefreshKey((k) => k + 1);
                await Promise.all([refreshCategories(), refreshBudgets()]);
                router.refresh();
              }}
            />
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="删除分类"
        description={
          deleteTarget
            ? deleteTarget.purchaseCount + deleteTarget.subscriptionCount > 0
              ? `分类「${deleteTarget.name}」当前关联了 ${deleteTarget.purchaseCount} 笔购物记录和 ${deleteTarget.subscriptionCount} 项订阅。删除后这些记录将自动归入「其他」分类，确定继续吗？`
              : `确定要删除分类「${deleteTarget.name}」吗？`
            : ""
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteCategory}
      />
    </div>
  );
}
