"use client";

import { Trash2, Tags, X } from "lucide-react";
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
    <div className="bg-indigo-50/90 border border-indigo-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 text-sm text-indigo-950">
        <span className="font-semibold">
          已选 {selectedCount} 项{entityLabel}
        </span>
        <button
          type="button"
          onClick={onClearSelection}
          disabled={disabled}
          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
          <span>取消选择</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-2">
          <label htmlFor={`batch-cat-${entityLabel}`} className="text-xs font-medium text-indigo-900">
            修改分类为
          </label>
          <select
            id={`batch-cat-${entityLabel}`}
            value={targetCategoryId}
            onChange={(e) => onTargetCategoryChange(Number(e.target.value))}
            disabled={disabled}
            className="h-8 px-2.5 text-xs bg-white border border-indigo-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            <Tags className="w-3.5 h-3.5" />
            <span>批量修改分类</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>批量删除</span>
        </button>
      </div>
    </div>
  );
}
