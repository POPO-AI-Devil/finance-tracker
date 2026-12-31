"use client";

import { useState, type RefObject } from "react";
import { ChevronDown, Filter, RotateCcw, Search } from "lucide-react";
import type { NormalizedPurchaseFilterState } from "@/lib/purchase-filter-request";
import type { CategoryWithUsage } from "@/lib/queries";

export function countActiveAdvancedPurchaseFilters(
  filters: Pick<
    NormalizedPurchaseFilterState,
    "provider" | "paymentMethod" | "note" | "minAmount" | "maxAmount" | "startDate" | "endDate"
  > &
    Partial<NormalizedPurchaseFilterState>,
): number {
  let count = 0;
  if (filters.provider.trim()) count += 1;
  if (filters.paymentMethod.trim()) count += 1;
  if (filters.note.trim()) count += 1;
  if (filters.minAmount.trim()) count += 1;
  if (filters.maxAmount.trim()) count += 1;
  if (filters.startDate.trim()) count += 1;
  if (filters.endDate.trim()) count += 1;
  return count;
}

const primarySelectClass =
  "h-[34px] max-w-44 px-3 text-[13px] font-medium bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border border-[var(--lp-glass-border)] rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-primary)] transition-colors duration-150 cursor-pointer";

const advancedInputClass =
  "h-[30px] px-2.5 text-[12.5px] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]";

export function PurchaseFiltersBar({
  filters,
  categories,
  availableMonths,
  providers,
  paymentMethods,
  hasFilters,
  validationError,
  displaySummary,
  searchInputRef,
  onImmediateChange,
  onDebouncedChange,
  onReset,
}: {
  filters: NormalizedPurchaseFilterState;
  categories: CategoryWithUsage[];
  availableMonths: string[];
  providers: string[];
  paymentMethods: string[];
  hasFilters: boolean;
  validationError: string | null;
  displaySummary?: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onImmediateChange: (patch: Partial<NormalizedPurchaseFilterState>) => void;
  onDebouncedChange: (patch: Partial<NormalizedPurchaseFilterState>) => void;
  onReset: () => void;
}) {
  const advancedCount = countActiveAdvancedPurchaseFilters(filters);
  const [userExpanded, setUserExpanded] = useState<boolean>(() => advancedCount > 0);
  const [prevAdvancedCount, setPrevAdvancedCount] = useState<number>(advancedCount);

  if (advancedCount !== prevAdvancedCount) {
    setPrevAdvancedCount(advancedCount);
    if (advancedCount > 0 && !userExpanded) {
      setUserExpanded(true);
    }
  }

  const expanded = userExpanded || Boolean(validationError);

  return (
    <div className="space-y-2.5">
      {/* Row 1: Single-line high-frequency toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="relative w-64 max-w-full">
            <Search
              className="w-3.5 h-3.5 text-[var(--lp-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              id="purchase-search"
              data-quick-search="true"
              type="search"
              aria-label="按名称搜索购物记录"
              value={filters.search}
              onChange={(e) => onDebouncedChange({ search: e.target.value })}
              placeholder="搜索商品名称..."
              className="w-full h-[34px] pl-8 pr-3 text-[13px] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] border border-[var(--lp-glass-border)] focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)] rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] transition-colors duration-150 focus:outline-none"
            />
          </div>

          <select
            id="filter-month"
            aria-label="按月份筛选"
            value={filters.month}
            onChange={(e) => onImmediateChange({ month: e.target.value })}
            className={primarySelectClass}
          >
            <option value="">全部月份</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            id="filter-category"
            aria-label="按分类筛选"
            value={filters.categoryId}
            onChange={(e) => onImmediateChange({ categoryId: e.target.value })}
            className={primarySelectClass}
          >
            <option value="">全部分类</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="purchase-advanced-filters"
            onClick={() => setUserExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] border text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
              expanded || advancedCount > 0
                ? "bg-[var(--lp-accent-soft)] border-[var(--lp-accent)]/20 text-[var(--lp-accent-fg)] font-semibold"
                : "bg-[var(--lp-surface)] border-[var(--lp-glass-border)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-primary)]"
            }`}
          >
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{advancedCount > 0 ? `更多筛选 (${advancedCount})` : "更多筛选"}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          {hasFilters && !expanded && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 h-[34px] px-2.5 text-xs font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>重置</span>
            </button>
          )}
        </div>

        {displaySummary && (
          <div className="text-[12.5px] text-[var(--lp-ink-muted)] lp-tabular shrink-0">
            {displaySummary}
          </div>
        )}
      </div>

      {/* Row 2: Collapsible glass advanced filters */}
      {expanded && (
        <div
          id="purchase-advanced-filters"
          className="lp-glass-card rounded-[var(--lp-radius-md)] px-3.5 py-3 flex flex-wrap items-center gap-2.5"
        >
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--lp-ink-secondary)]">
            <span className="shrink-0">服务商</span>
            <select
              id="filter-provider"
              aria-label="按服务商筛选"
              value={filters.provider}
              onChange={(e) => onImmediateChange({ provider: e.target.value })}
              className={`${advancedInputClass} max-w-44`}
            >
              <option value="">全部服务商</option>
              {providers.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--lp-ink-secondary)]">
            <span className="shrink-0">支付方式</span>
            <select
              id="filter-payment-method"
              aria-label="按支付方式筛选"
              value={filters.paymentMethod}
              onChange={(e) => onImmediateChange({ paymentMethod: e.target.value })}
              className={`${advancedInputClass} max-w-40`}
            >
              <option value="">全部支付方式</option>
              {paymentMethods.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--lp-ink-secondary)]">
            <span className="shrink-0">备注</span>
            <input
              id="filter-note"
              type="search"
              aria-label="按备注关键字筛选"
              value={filters.note}
              onChange={(e) => onDebouncedChange({ note: e.target.value })}
              placeholder="备注关键字..."
              className={`${advancedInputClass} w-36`}
            />
          </label>

          <div className="inline-flex items-center gap-1.5 text-xs text-[var(--lp-ink-secondary)]">
            <label htmlFor="filter-min-amount" className="shrink-0">
              金额(元)
            </label>
            <input
              id="filter-min-amount"
              type="text"
              inputMode="decimal"
              aria-label="最小金额"
              value={filters.minAmount}
              onChange={(e) => onDebouncedChange({ minAmount: e.target.value })}
              placeholder="最低"
              className={`${advancedInputClass} w-20 lp-tabular`}
            />
            <span className="text-[var(--lp-ink-muted)]">–</span>
            <input
              id="filter-max-amount"
              type="text"
              inputMode="decimal"
              aria-label="最大金额"
              value={filters.maxAmount}
              onChange={(e) => onDebouncedChange({ maxAmount: e.target.value })}
              placeholder="最高"
              className={`${advancedInputClass} w-20 lp-tabular`}
            />
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs text-[var(--lp-ink-secondary)]">
            <label htmlFor="filter-start-date" className="shrink-0">
              日期范围
            </label>
            <input
              id="filter-start-date"
              type="date"
              aria-label="开始日期"
              value={filters.startDate}
              onChange={(e) => onImmediateChange({ startDate: e.target.value })}
              className={`${advancedInputClass} lp-tabular`}
            />
            <span className="text-[var(--lp-ink-muted)]">–</span>
            <input
              id="filter-end-date"
              type="date"
              aria-label="结束日期"
              value={filters.endDate}
              onChange={(e) => onImmediateChange({ endDate: e.target.value })}
              className={`${advancedInputClass} lp-tabular`}
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={onReset}
              className="ml-auto inline-flex items-center gap-1 h-[30px] px-2.5 text-xs font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-xs)] transition-colors duration-150 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>重置筛选</span>
            </button>
          )}
        </div>
      )}

      {validationError && (
        <div
          role="alert"
          className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3 py-2 text-xs font-medium"
        >
          {validationError}
        </div>
      )}
    </div>
  );
}
