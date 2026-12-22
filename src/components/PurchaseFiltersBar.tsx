"use client";

import type { RefObject } from "react";
import { RotateCcw, Search } from "lucide-react";
import type { NormalizedPurchaseFilterState } from "@/lib/purchase-filter-request";
import type { CategoryWithUsage } from "@/lib/queries";
import { ProviderFilter } from "./PaymentFields";

export function PurchaseFiltersBar({
  filters,
  categories,
  availableMonths,
  providers,
  paymentMethods,
  hasFilters,
  validationError,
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
  searchInputRef: RefObject<HTMLInputElement | null>;
  onImmediateChange: (patch: Partial<NormalizedPurchaseFilterState>) => void;
  onDebouncedChange: (patch: Partial<NormalizedPurchaseFilterState>) => void;
  onReset: () => void;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="filter-month" className="text-xs font-medium text-slate-500">
            月份
          </label>
          <select
            id="filter-month"
            value={filters.month}
            onChange={(e) => onImmediateChange({ month: e.target.value })}
            className="h-9 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">全部月份</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="filter-category" className="text-xs font-medium text-slate-500">
            分类
          </label>
          <select
            id="filter-category"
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

        <ProviderFilter
          values={providers}
          value={filters.provider}
          onChange={(provider) => onImmediateChange({ provider })}
        />

        <div className="flex items-center gap-2">
          <label htmlFor="filter-payment-method" className="text-xs font-medium text-slate-500">
            支付方式
          </label>
          <select
            id="filter-payment-method"
            aria-label="按支付方式筛选"
            value={filters.paymentMethod}
            onChange={(e) => onImmediateChange({ paymentMethod: e.target.value })}
            className="h-9 max-w-44 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">全部支付方式</option>
            {paymentMethods.map((method) => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-52">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            id="purchase-search"
            data-shortcut-search="true"
            type="search"
            aria-label="按名称搜索购物记录"
            value={filters.search}
            onChange={(e) => onDebouncedChange({ search: e.target.value })}
            placeholder="按商品名称搜索... (按 / 聚焦)"
            className="w-full h-9 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
        <div className="flex items-center gap-2 min-w-48 flex-1 max-w-xs">
          <label htmlFor="filter-note" className="text-xs font-medium text-slate-500 shrink-0">
            备注
          </label>
          <input
            id="filter-note"
            type="search"
            aria-label="按备注关键字筛选"
            value={filters.note}
            onChange={(e) => onDebouncedChange({ note: e.target.value })}
            placeholder="备注关键字..."
            className="w-full h-9 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="filter-min-amount" className="text-xs font-medium text-slate-500">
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
            className="w-24 h-9 px-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <span className="text-xs text-slate-400">–</span>
          <input
            id="filter-max-amount"
            type="text"
            inputMode="decimal"
            aria-label="最大金额"
            value={filters.maxAmount}
            onChange={(e) => onDebouncedChange({ maxAmount: e.target.value })}
            placeholder="最高"
            className="w-24 h-9 px-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="filter-start-date" className="text-xs font-medium text-slate-500">
            日期范围
          </label>
          <input
            id="filter-start-date"
            type="date"
            aria-label="开始日期"
            value={filters.startDate}
            onChange={(e) => onImmediateChange({ startDate: e.target.value })}
            className="h-9 px-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <span className="text-xs text-slate-400">–</span>
          <input
            id="filter-end-date"
            type="date"
            aria-label="结束日期"
            value={filters.endDate}
            onChange={(e) => onImmediateChange({ endDate: e.target.value })}
            className="h-9 px-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={onReset}
            className="ml-auto inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置</span>
          </button>
        )}
      </div>

      {validationError && (
        <div role="alert" className="text-xs text-rose-600">
          {validationError}
        </div>
      )}
    </div>
  );
}
