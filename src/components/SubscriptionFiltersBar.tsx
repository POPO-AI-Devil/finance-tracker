"use client";

import type { RefObject } from "react";
import { RotateCcw, Search } from "lucide-react";
import type { CategoryWithUsage, SubscriptionStatusCounts } from "@/lib/queries";
import type {
  ExtendedSubscriptionStatusFilter,
  SubscriptionFilterState,
} from "@/lib/subscription-filters";
import { ProviderFilter } from "./PaymentFields";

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
  const statusTabs: Array<{ key: ExtendedSubscriptionStatusFilter; label: string }> = [
    { key: "all", label: `全部 (${counts.all})` },
    { key: "active", label: `在用 (${counts.active})` },
    { key: "expired", label: `已过期 (${counts.expired})` },
    { key: "dueSoon", label: `7 天内订阅提醒 (${counts.dueSoon})` },
    { key: "cancelled", label: `已取消 (${counts.cancelled})` },
  ];

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-wrap items-center gap-3">
        <ProviderFilter
          values={providers}
          value={filters.provider}
          onChange={(provider) => onImmediateChange({ provider })}
        />

        <div className="flex items-center gap-2">
          <label htmlFor="sub-filter-category" className="text-xs font-medium text-slate-500">
            分类
          </label>
          <select
            id="sub-filter-category"
            aria-label="按分类筛选订阅"
            value={filters.categoryId}
            onChange={(e) => onImmediateChange({ categoryId: e.target.value })}
            className="h-9 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">全部分类</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-56">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            id="sub-search"
            data-shortcut-search="true"
            type="search"
            aria-label="按名称搜索订阅"
            value={filters.search}
            onChange={(e) => onDebouncedSearchChange(e.target.value)}
            placeholder="按订阅名称搜索... (按 / 聚焦)"
            className="w-full h-9 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {statusTabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => onImmediateChange({ status: tab.key })}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
              filters.status === tab.key
                ? "bg-indigo-600 text-white border-indigo-600"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}
