"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Database, Download, Plus, ShieldCheck, Trash2 } from "lucide-react";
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

export function SettingsClient({
  initialCategories,
  initialBudgets,
  dbPath,
  initialBackupState,
  initialNotifyState,
  csvImportMaxBytes = DEFAULT_CSV_IMPORT_MAX_MB * 1024 * 1024,
}: {
  initialCategories: CategoryWithUsage[];
  initialBudgets: BudgetRow[];
  dbPath: string;
  initialBackupState: InitialBackupState;
  initialNotifyState: InitialNotifyState;
  csvImportMaxBytes?: number;
}) {
  const router = useRouter();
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">分类与设置</h1>
        <p className="text-sm text-slate-500 mt-1">
          自定义收支分类，并管理本地 SQLite 数据导出与备份说明
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      {/* Category Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">消费分类管理</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            预置餐饮、日用、数码、服饰、交通、娱乐、其他。删除已使用的分类时，原记录会自动归入「其他」。
          </p>
        </div>

        <form onSubmit={handleAddCategory} className="flex flex-wrap items-end gap-4 pb-4 border-b border-slate-100">
          <div className="w-64">
            <label htmlFor="category-name" className="block text-xs font-medium text-slate-700 mb-1">
              新增分类名称
            </label>
            <input
              id="category-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：宠物、医疗、学习..."
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <div className="text-xs font-medium text-slate-700 mb-1.5">标签颜色</div>
            <div className="flex items-center gap-2 h-10">
              {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`选择颜色 ${swatch}`}
                  onClick={() => setColor(swatch)}
                  className={`w-6 h-6 rounded-full transition-transform ${
                    color === swatch
                      ? "ring-2 ring-offset-2 ring-slate-900 scale-110"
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
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? "添加中..." : "添加分类"}</span>
          </button>
        </form>

        <div className="divide-y divide-slate-100">
          {categories.map((cat) => {
            const totalUsage = cat.purchaseCount + cat.subscriptionCount;
            return (
              <div
                key={cat.id}
                className="py-3 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <CategoryBadge name={cat.name} color={cat.color} />
                  {cat.isPreset && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-500">
                      预置
                    </span>
                  )}
                  <span className="text-xs text-slate-500">
                    {cat.purchaseCount} 笔购物 · {cat.subscriptionCount} 项订阅
                  </span>
                </div>

                {cat.isProtected ? (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>默认分类（不可删除）</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(cat)}
                    aria-label={`删除分类 ${cat.name}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>删除{totalUsage > 0 ? "并迁移" : ""}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Budget Settings */}
      <BudgetSettingsSection
        key={budgetsRevision}
        categories={categories}
        budgets={budgets}
        onBudgetsUpdated={setBudgets}
      />

      {/* Export & Backup Info */}
      <div className="grid grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">数据导出（CSV）</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              导出 UTF-8（含 BOM）格式 CSV 文件，可直接用 Excel 或 Numbers 打开查看
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href="/api/export/purchases"
              download
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100"
            >
              <Download className="w-4 h-4 text-indigo-600" />
              <span>导出全部购物记录 CSV</span>
            </a>
            <a
              href="/api/export/subscriptions"
              download
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100"
            >
              <Download className="w-4 h-4 text-teal-600" />
              <span>导出全部订阅管理 CSV</span>
            </a>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">本地数据与备份</h2>
          </div>
          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <div>
              数据库位置：
              <code className="ml-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono">
                {dbPath}
              </code>
            </div>
            <p>
              所有数据均存储在本地 SQLite 单文件中，不上传任何服务器。定期复制{" "}
              <code className="px-1 py-0.5 rounded bg-slate-100 font-mono">{dbPath}</code>{" "}
              即可完成完整备份。
            </p>
          </div>
        </section>
      </div>

      <CsvImportSection
        maxImportBytes={csvImportMaxBytes}
        onDataImported={async () => {
          await refreshCategories();
          router.refresh();
        }}
      />

      <NotifySettingsSection
        initialState={initialNotifyState}
        refreshKey={notifyRefreshKey}
        restoredCredentialChannels={restoredCredentialChannels}
      />

      <BackupRestoreSection
        initialState={initialBackupState}
        onDataRestored={async (meta) => {
          setRestoredCredentialChannels(meta?.notifyCredentialChannels ?? []);
          setNotifyRefreshKey((k) => k + 1);
          await Promise.all([refreshCategories(), refreshBudgets()]);
          router.refresh();
        }}
      />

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
