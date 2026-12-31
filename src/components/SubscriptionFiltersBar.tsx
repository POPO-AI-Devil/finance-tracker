"use client";

import type { RefObject } from "react";
import { RotateCcw, Search } from "lucide-react";
import type { CategoryWithUsage, SubscriptionStatusCounts } from "@/lib/queries";
import type {
  ExtendedSubscriptionStatusFilter,
  SubscriptionFilterState,
} from "@/lib/subscription-filters";

const selectClass =
  "h-[34px] max-w-44 px-3 text-[13px] font-medium bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border border-[var(--lp-glass-border)] rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-primary)] transition-colors duration-150 cursor-pointer";

export function SubscriptionFiltersBar({
  filters,
  categories,
  providers,
  counts,
  hasFilters,
  searchInputRef,
  onImmediateChange,
  onDebouncedSearchChange,
  onReset,
}: {
  filters: SubscriptionFilterState;
  categories: CategoryWithUsage[];
  providers: string[];
  counts: SubscriptionStatusCounts;
  hasFilters: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onImmediateChange: (patch: Partial<SubscriptionFilterState>) => void;
  onDebouncedSearchChange: (search: string) => void;
  onReset: () => void;
}) {
  const statusTabs: Array<{
    key: ExtendedSubscriptionStatusFilter;
    label: string;
    count: number;
    highlight?: boolean;
  }> = [
    { key: "all", label: "全部", count: counts.all },
    { key: "active", label: "在用", count: counts.active },
    { key: "dueSoon", label: "7天提醒", count: counts.dueSoon, highlight: counts.dueSoon > 0 },
    { key: "expired", label: "已过期", count: counts.expired },
    { key: "cancelled", label: "已取消", count: counts.cancelled },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="relative w-56 max-w-full">
          <Search
            className="w-3.5 h-3.5 text-[var(--lp-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            id="sub-search"
            data-quick-search="true"
            type="search"
            aria-label="按名称搜索订阅"
            value={filters.search}
            onChange={(e) => onDebouncedSearchChange(e.target.value)}
            placeholder="搜索订阅名称..."
            className="w-full h-[34px] pl-8 pr-3 text-[13px] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] border border-[var(--lp-glass-border)] focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)] rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] transition-colors duration-150 focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="按状态筛选订阅"
          className="inline-flex items-center gap-[3px] bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] p-[3px] rounded-[var(--lp-radius-sm)] overflow-x-auto max-w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
        >
          {statusTabs.map((tab) => {
            const active = filters.status === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={active}
                onClick={() => onImmediateChange({ status: tab.key })}
                className={`h-7 px-2.5 rounded-[4px] text-[12.5px] whitespace-nowrap inline-flex items-center gap-1 transition-colors duration-150 cursor-pointer ${
                  active
                    ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                    : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`lp-tabular text-xs ${
                    tab.highlight && !active
                      ? "text-[var(--lp-warning-fg)] font-semibold"
                      : active
                        ? "text-[var(--lp-ink-muted)] font-medium"
                        : "text-[var(--lp-ink-muted)]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <select
          id="sub-filter-category"
          aria-label="按分类筛选订阅"
          value={filters.categoryId}
          onChange={(e) => onImmediateChange({ categoryId: e.target.value })}
          className={selectClass}
        >
          <option value="">全部分类</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>

        <select
          id="sub-filter-provider"
          aria-label="按服务商筛选"
          value={filters.provider}
          onChange={(e) => onImmediateChange({ provider: e.target.value })}
          className={selectClass}
        >
          <option value="">全部服务商</option>
          {providers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>

        {hasFilters && (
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
    </div>
  );
}
