"use client";

import { useState } from "react";
import { RotateCcw, Save, Trash2 } from "lucide-react";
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
      className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
            月度预算设置
          </h2>
          <p className="text-xs text-[var(--lp-ink-secondary)] mt-1">
            设置月度总预算与各分类月度预算（单位：人民币元）。支持每月沿用默认值，或为指定月份设置单月覆盖。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="预算生效方式"
            className="inline-flex items-center gap-[2px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface-strong)] p-[2px]"
          >
            <button
              type="button"
              aria-pressed={mode === "default"}
              onClick={() => handleModeChange("default")}
              className={`h-7 px-3 rounded-[4px] text-xs transition-colors duration-150 cursor-pointer ${
                mode === "default"
                  ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                  : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
              }`}
            >
              每月沿用默认值
            </button>
            <button
              type="button"
              aria-pressed={mode === "override"}
              onClick={() => handleModeChange("override")}
              className={`h-7 px-3 rounded-[4px] text-xs transition-colors duration-150 cursor-pointer ${
                mode === "override"
                  ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                  : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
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
              className="h-8 px-2.5 text-xs font-medium lp-tabular rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
            />
          )}
        </div>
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

      <form onSubmit={handleSave} className="space-y-4">
        {/* Highlighted Monthly Total Budget Row */}
        <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-canvas)] p-4 flex flex-wrap items-center justify-between gap-4 border-l-[3px] border-l-[var(--lp-accent)]">
          <div>
            <label
              htmlFor="budget-total"
              className="block text-[13.5px] font-semibold text-[var(--lp-ink-primary)]"
            >
              {mode === "default" ? "月度总预算（默认）" : `${selectedMonth} 月度总预算（覆盖）`}
            </label>
            <p className="text-xs text-[var(--lp-ink-secondary)] mt-0.5">
              {mode === "override" && totalDefaultCents !== undefined
                ? `留空则沿用默认总预算 ${formatCentsToYuan(totalDefaultCents)}`
                : "用于看板总体预算健康度与日均可用计算，留空表示不限制"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <span
                className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-[var(--lp-ink-muted)]"
                aria-hidden="true"
              >
                ¥
              </span>
              <input
                id="budget-total"
                type="text"
                inputMode="decimal"
                value={totalInput}
                onChange={(e) => setTotalInput(e.target.value)}
                placeholder="如 5000.00"
                className="w-40 h-9 pl-7 pr-3 text-[13.5px] font-semibold lp-tabular rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] placeholder:font-normal placeholder:text-[var(--lp-ink-muted)] focus:outline-none focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
              />
            </div>
            {totalInput !== "" && (
              <button
                type="button"
                onClick={() => setTotalInput("")}
                title="清空总预算"
                aria-label="清空总预算"
                className="w-8 h-8 rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface)] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Per-Category Budgets Compact 2-Column Grid */}
        <div className="space-y-2.5">
          <div className="text-xs font-medium text-[var(--lp-ink-secondary)]">
            {mode === "default"
              ? "各分类月度预算（每月默认）"
              : `各分类月度预算（仅覆盖 ${selectedMonth}）`}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {categories.map((cat) => {
              const catDefault = defaultByScope.get(String(cat.id));
              const inputValue = categoryInputs[cat.id] ?? "";
              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <CategoryBadge name={cat.name} color={cat.color} />
                    {mode === "override" && catDefault !== undefined && (
                      <div className="text-xs text-[var(--lp-ink-muted)] lp-tabular mt-1 whitespace-nowrap">
                        默认 {formatCentsToYuan(catDefault)}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="relative">
                      <span
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[var(--lp-ink-muted)]"
                        aria-hidden="true"
                      >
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
                        className="w-32 h-8 pl-6 pr-2.5 text-xs lp-tabular rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] focus:outline-none focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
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
                        aria-label={`清空${cat.name}预算`}
                        className="w-7 h-7 rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface)] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--lp-hairline)]">
          <span className="text-xs text-[var(--lp-ink-muted)]">
            留空并保存将清除该项在当前生效方式下的预算设置
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>
              {saving
                ? "保存中…"
                : mode === "default"
                  ? "保存默认预算"
                  : `保存 ${selectedMonth} 覆盖预算`}
            </span>
          </button>
        </div>
      </form>

      {/* Existing Monthly Overrides List */}
      {overrides.length > 0 && (
        <div className="pt-4 border-t border-[var(--lp-hairline)] space-y-2.5">
          <div className="text-xs font-semibold text-[var(--lp-ink-primary)] lp-tabular">
            已设置的单月覆盖（{overrides.length} 条）
          </div>
          <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-canvas)] divide-y divide-[var(--lp-hairline)]">
            {overrides.map((item) => {
              const cat = item.categoryId !== null ? categoryById.get(item.categoryId) : null;
              return (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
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
                      className="px-2 py-0.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] text-[var(--lp-ink-primary)] font-mono hover:bg-[var(--lp-accent-soft)] hover:text-[var(--lp-accent)] transition-colors duration-150 cursor-pointer"
                    >
                      {item.month}
                    </button>
                    {cat ? (
                      <CategoryBadge name={cat.name} color={cat.color} />
                    ) : (
                      <span className="font-medium text-[var(--lp-ink-primary)]">月度总预算</span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold text-[var(--lp-ink-primary)] lp-tabular">
                      {formatCentsToYuan(item.amountCents)}
                    </span>
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => handleDeleteOverride(item.id)}
                      aria-label={`删除 ${item.month} 覆盖预算`}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-[var(--lp-radius-xs)] text-[var(--lp-danger-fg)] hover:bg-[var(--lp-danger-bg)] disabled:opacity-40 transition-colors duration-150 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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
