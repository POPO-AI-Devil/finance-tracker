"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { PURCHASE_PAGE_SIZE_OPTIONS } from "@/lib/validation";

function getPageNumbers(currentPage: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = Array.from(pages)
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b);

  const result: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    if (i > 0 && p - sorted[i - 1] > 1) {
      result.push("ellipsis");
    }
    result.push(p);
  }
  return result;
}

export function PaginationBar({
  page,
  pageSize,
  totalCount,
  totalPages,
  loading = false,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextPageSize: number) => void;
}) {
  const startItem = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(totalCount, page * pageSize);
  const pageNumbers = getPageNumbers(page, totalPages);

  return (
    <div className="shrink-0 px-4 py-2.5 border-t border-[var(--lp-hairline)] bg-[var(--lp-canvas)] flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--lp-ink-secondary)]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="lp-tabular">
          显示第 <strong className="font-semibold text-[var(--lp-ink-primary)]">{startItem}</strong>–
          <strong className="font-semibold text-[var(--lp-ink-primary)]">{endItem}</strong> 条，共{" "}
          <strong className="font-semibold text-[var(--lp-ink-primary)]">{totalCount}</strong> 条
        </span>

        <div className="flex items-center gap-1.5">
          <label htmlFor="purchase-page-size" className="text-[var(--lp-ink-muted)]">
            每页
          </label>
          <select
            id="purchase-page-size"
            aria-label="每页显示条数"
            value={pageSize}
            disabled={loading}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-7 px-2 text-xs bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-primary)] font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50"
          >
            {PURCHASE_PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt} 条
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={loading || page <= 1}
          aria-label="上一页"
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-primary)] font-medium transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>上一页</span>
        </button>

        {pageNumbers.map((entry, idx) =>
          entry === "ellipsis" ? (
            <span key={`e-${idx}`} className="px-1.5 text-[var(--lp-ink-muted)]">
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => onPageChange(entry)}
              disabled={loading}
              aria-current={entry === page ? "page" : undefined}
              className={`h-7 min-w-7 px-2 rounded-[var(--lp-radius-xs)] text-xs font-medium transition-colors duration-150 lp-tabular cursor-pointer ${
                entry === page
                  ? "bg-[var(--lp-accent)] text-[var(--lp-ink-on-accent)] font-semibold"
                  : "bg-transparent text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-surface)] hover:text-[var(--lp-ink-primary)]"
              }`}
            >
              {entry}
            </button>
          ),
        )}

        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={loading || page >= totalPages}
          aria-label="下一页"
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-primary)] font-medium transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <span>下一页</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
