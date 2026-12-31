"use client";

import { Tags, Trash2, X } from "lucide-react";
import type { CategoryWithUsage } from "@/lib/queries";

export function BatchToolbar({
  selectedCount,
  entityLabel,
  categories,
  targetCategoryId,
  onTargetCategoryChange,
  onUpdateCategory,
  onDelete,
  onClearSelection,
  disabled = false,
}: {
  selectedCount: number;
  entityLabel: string;
  categories: CategoryWithUsage[];
  targetCategoryId: number;
  onTargetCategoryChange: (categoryId: number) => void;
  onUpdateCategory: () => void;
  onDelete: () => void;
  onClearSelection: () => void;
  disabled?: boolean;
}) {
  if (selectedCount === 0) return null;

  return (
    <div
      role="region"
      aria-label={`批量操作${entityLabel}`}
      className="shrink-0 bg-[var(--lp-accent-soft)] rounded-[var(--lp-radius-md)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-all duration-150"
    >
      <div className="flex items-center gap-3 text-[13px]">
        <span className="font-semibold text-[var(--lp-accent)] lp-tabular">
          已选 {selectedCount} 项{entityLabel}
        </span>
        <button
          type="button"
          onClick={onClearSelection}
          disabled={disabled}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--lp-accent)] hover:underline disabled:opacity-50 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>取消选择</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <label
            htmlFor={`batch-cat-${entityLabel}`}
            className="text-xs font-medium text-[var(--lp-ink-secondary)]"
          >
            修改分类为
          </label>
          <select
            id={`batch-cat-${entityLabel}`}
            value={targetCategoryId}
            onChange={(e) => onTargetCategoryChange(Number(e.target.value))}
            disabled={disabled}
            className="h-[30px] px-2.5 text-xs bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-primary)] focus:outline-none focus:border-[var(--lp-accent)]"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onUpdateCategory}
            disabled={disabled}
            className="inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            <Tags className="w-3.5 h-3.5" />
            <span>批量修改分类</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[var(--lp-radius-sm)] text-xs font-semibold text-[var(--lp-danger-fg)] bg-[var(--lp-danger-bg)] hover:bg-[#fbe4e4] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>批量删除</span>
        </button>
      </div>
    </div>
  );
}
