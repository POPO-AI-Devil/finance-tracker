"use client";

import { useState } from "react";
import { PiggyBank, RotateCcw, Save, Trash2 } from "lucide-react";
import type { BudgetRow } from "@/db/schema";
import { formatCentsForInput, formatCentsToYuan, getCurrentYearMonth } from "@/lib/finance";
import type { CategoryWithUsage } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";

type BudgetMode = "default" | "override";

function buildInputState(
  budgets: BudgetRow[],
  categories: CategoryWithUsage[],
  mode: BudgetMode,
  selectedMonth: string,
): { totalInput: string; categoryInputs: Record<number, string> } {
  const targetMonth = mode === "default" ? null : selectedMonth;
  let totalInput = "";
  const categoryInputs: Record<number, string> = {};
  for (const cat of categories) {
    categoryInputs[cat.id] = "";
  }

  for (const row of budgets) {
    if (row.month !== targetMonth) continue;
    const formatted = formatCentsForInput(row.amountCents);
    if (row.categoryId === null) {
      totalInput = formatted;
    } else if (row.categoryId in categoryInputs) {
      categoryInputs[row.categoryId] = formatted;
    }
  }
  return { totalInput, categoryInputs };
}

export function BudgetSettingsSection({
  categories,
  budgets,
  onBudgetsUpdated,
}: {
  categories: CategoryWithUsage[];
  budgets: BudgetRow[];
  onBudgetsUpdated: (nextBudgets: BudgetRow[]) => void;
}) {
  const defaultMonth = getCurrentYearMonth();
  const [mode, setMode] = useState<BudgetMode>("default");
  const [selectedMonth, setSelectedMonth] = useState<string>(defaultMonth);

  const initialInputs = buildInputState(budgets, categories, "default", defaultMonth);
  const [totalInput, setTotalInput] = useState<string>(initialInputs.totalInput);
  const [categoryInputs, setCategoryInputs] = useState<Record<number, string>>(
    initialInputs.categoryInputs,
  );
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const defaultByScope = new Map<string, number>();
  for (const row of budgets) {
    if (row.month === null) {
      defaultByScope.set(row.categoryId === null ? "total" : String(row.categoryId), row.amountCents);
    }
  }
  const overrides = budgets.filter((b) => b.month !== null);

  function syncInputs(nextBudgets: BudgetRow[], nextMode: BudgetMode, nextMonth: string) {
    const next = buildInputState(nextBudgets, categories, nextMode, nextMonth);
    setTotalInput(next.totalInput);
    setCategoryInputs(next.categoryInputs);
  }

  function handleModeChange(nextMode: BudgetMode) {
    setMode(nextMode);
    setError(null);
    setNotice(null);
    syncInputs(budgets, nextMode, selectedMonth);
  }

  function handleMonthChange(nextMonth: string) {
    if (!/^\d{4}-\d{2}$/.test(nextMonth)) return;
    setSelectedMonth(nextMonth);
    setError(null);
    setNotice(null);
    syncInputs(budgets, mode, nextMonth);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    const targetMonth = mode === "default" ? null : selectedMonth;
    const items = [
      { categoryId: null, amountYuan: totalInput.trim() },
      ...categories.map((cat) => ({
        categoryId: cat.id,
        amountYuan: (categoryInputs[cat.id] ?? "").trim(),
      })),
    ];

    try {
      const res = await fetch("/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: targetMonth, items }),
      });
      const payload = (await res.json()) as { error?: string; budgets?: BudgetRow[] };
      if (!res.ok || !payload.budgets) {
        throw new Error(payload.error ?? "保存预算失败");
      }
      onBudgetsUpdated(payload.budgets);
      syncInputs(payload.budgets, mode, selectedMonth);
      setNotice(
        mode === "default"
          ? "已保存每月默认预算设置"
          : `已保存 ${selectedMonth} 的月度覆盖预算`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存预算失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteOverride(id: number) {
    setDeletingId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/budgets/${id}`, { method: "DELETE" });
      const payload = (await res.json()) as { error?: string; budgets?: BudgetRow[] };
      if (!res.ok || !payload.budgets) {
        throw new Error(payload.error ?? "删除预算失败");
      }
      onBudgetsUpdated(payload.budgets);
      syncInputs(payload.budgets, mode, selectedMonth);
      setNotice("已删除该月度覆盖预算");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除预算失败");
    } finally {
      setDeletingId(null);
    }
  }

  const totalDefaultCents = defaultByScope.get("total");

  return (
    <section
      id="budgets"
      className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <PiggyBank className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">预算设置</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            设置月度总预算与各分类月度预算（单位：人民币元）。支持每月沿用同一默认值，或为指定月份设置覆盖值。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => handleModeChange("default")}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                mode === "default"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              每月沿用默认值
            </button>
            <button
              type="button"
              onClick={() => handleModeChange("override")}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                mode === "override"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              指定月份覆盖
            </button>
          </div>

          {mode === "override" && (
            <input
              type="month"
              aria-label="选择覆盖月份"
              value={selectedMonth}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="h-9 px-2.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          )}
        </div>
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

      <form onSubmit={handleSave} className="space-y-5">
        {/* Monthly Total Budget */}
        <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <label htmlFor="budget-total" className="block text-sm font-semibold text-slate-900">
              {mode === "default" ? "月度总预算（默认）" : `${selectedMonth} 月度总预算（覆盖）`}
            </label>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === "override" && totalDefaultCents !== undefined
                ? `留空则沿用默认总预算 ${formatCentsToYuan(totalDefaultCents)}`
                : "用于看板总体预算进度与日均可用计算，留空表示不限制"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                ¥
              </span>
              <input
                id="budget-total"
                type="text"
                inputMode="decimal"
                value={totalInput}
                onChange={(e) => setTotalInput(e.target.value)}
                placeholder="如 5000.00"
                className="w-40 h-9 pl-7 pr-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            {totalInput !== "" && (
              <button
                type="button"
                onClick={() => setTotalInput("")}
                title="清空总预算"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-white"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Per-Category Budgets */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600">
            {mode === "default"
              ? "各分类月度预算（每月默认）"
              : `各分类月度预算（仅覆盖 ${selectedMonth}）`}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {categories.map((cat) => {
              const catDefault = defaultByScope.get(String(cat.id));
              const inputValue = categoryInputs[cat.id] ?? "";
              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3.5 py-2.5 bg-slate-50/40"
                >
                  <div className="min-w-0">
                    <CategoryBadge name={cat.name} color={cat.color} />
                    {mode === "override" && catDefault !== undefined && (
                      <div className="text-[11px] text-slate-400 mt-1">
                        默认 {formatCentsToYuan(catDefault)}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                        ¥
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`${cat.name}预算`}
                        value={inputValue}
                        onChange={(e) =>
                          setCategoryInputs((prev) => ({
                            ...prev,
                            [cat.id]: e.target.value,
                          }))
                        }
                        placeholder="留空不设"
                        className="w-32 h-8 pl-6 pr-2.5 text-xs tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    {inputValue !== "" && (
                      <button
                        type="button"
                        onClick={() =>
                          setCategoryInputs((prev) => ({
                            ...prev,
                            [cat.id]: "",
                          }))
                        }
                        title={`清空${cat.name}预算`}
                        className="p-1.5 rounded text-slate-400 hover:text-slate-600 hover:bg-white"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <span className="text-xs text-slate-400">
            留空并保存将清除该项在当前生效方式下的预算设置
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving
                ? "保存中..."
                : mode === "default"
                  ? "保存默认预算"
                  : `保存 ${selectedMonth} 覆盖预算`}
            </span>
          </button>
        </div>
      </form>

      {/* Existing Monthly Overrides List */}
      {overrides.length > 0 && (
        <div className="pt-4 border-t border-slate-100 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">
            已设置的单月覆盖（{overrides.length} 条）
          </div>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {overrides.map((item) => {
              const cat = item.categoryId !== null ? categoryById.get(item.categoryId) : null;
              return (
                <div
                  key={item.id}
                  className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (item.month) {
                          setMode("override");
                          setSelectedMonth(item.month);
                          syncInputs(budgets, "override", item.month);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      {item.month}
                    </button>
                    {cat ? (
                      <CategoryBadge name={cat.name} color={cat.color} />
                    ) : (
                      <span className="font-medium text-slate-800">月度总预算</span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold text-slate-900 tabular-nums">
                      {formatCentsToYuan(item.amountCents)}
                    </span>
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => handleDeleteOverride(item.id)}
                      aria-label={`删除 ${item.month} 覆盖预算`}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
