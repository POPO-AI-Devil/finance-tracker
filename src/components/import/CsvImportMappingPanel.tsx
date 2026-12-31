"use client";

import { GENERIC_CSV_FIELD_DEFS, type GenericCsvField } from "@/lib/import/mapping";
import type { CsvEncodingOption } from "@/lib/import/decode";
import type { CsvImportPreviewResult } from "@/lib/import/preview";
import type { CategoryAction } from "@/lib/import/rows";

function encodingLabel(detected: CsvImportPreviewResult["detectedEncoding"]): string {
  if (detected === "utf-8-bom") return "UTF-8 (BOM)";
  if (detected === "gbk") return "GBK";
  return "UTF-8";
}

function sourceLabel(source: CsvImportPreviewResult["sourceType"]): string {
  if (source === "finance-purchases") return "已自动识别：本工具购物 CSV";
  if (source === "finance-subscriptions") return "已自动识别：本工具订阅 CSV";
  return "通用 CSV（请检查或映射字段）";
}

export function CsvImportMappingPanel({
  filename,
  preview,
  encoding,
  loading,
  onEncodingChange,
  onMappingChange,
  onCategoryActionChange,
  onBulkCategoryAction,
}: {
  filename: string;
  preview: CsvImportPreviewResult;
  encoding: CsvEncodingOption;
  loading: boolean;
  onEncodingChange: (next: CsvEncodingOption) => void;
  onMappingChange: (field: GenericCsvField, colIndex: number | null) => void;
  onCategoryActionChange: (categoryName: string, action: CategoryAction) => void;
  onBulkCategoryAction: (action: CategoryAction) => void;
}) {
  const sampleRow = preview.sampleRows[0] ?? [];

  return (
    <div className="space-y-4">
      {/* File & Source Info Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] border border-[var(--lp-hairline-strong)] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono font-medium text-[var(--lp-ink-primary)]">{filename}</span>
          <span
            className={`px-2 py-0.5 rounded-full font-medium ${
              preview.sourceType === "generic"
                ? "bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)]"
                : "bg-[var(--lp-accent-soft)] text-[var(--lp-accent-fg)]"
            }`}
          >
            {sourceLabel(preview.sourceType)}
          </span>
          <span className="px-2 py-0.5 rounded bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-secondary)]">
            识别编码：{encodingLabel(preview.detectedEncoding)}
          </span>
        </div>

        <label className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
          <span>文件编码：</span>
          <select
            aria-label="选择 CSV 文件编码"
            value={encoding}
            disabled={loading}
            onChange={(e) => onEncodingChange(e.target.value as CsvEncodingOption)}
            className="h-8 px-2.5 rounded-[var(--lp-radius-xs)] border border-[var(--lp-hairline-strong)] bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] text-xs focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
          >
            <option value="auto">自动检测</option>
            <option value="utf-8">UTF-8</option>
            <option value="gbk">GBK</option>
          </select>
        </label>
      </div>

      {/* Column Mapping for Generic CSV */}
      {preview.sourceType === "generic" ? (
        <div className="rounded-[var(--lp-radius-md)] border border-[var(--lp-hairline-strong)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--lp-ink-primary)]">列映射到系统字段</h3>
              <p className="text-xs text-[var(--lp-ink-secondary)] mt-0.5">
                「名称」「日期」与「金额 / 实付人民币」为必填；外币交易需同时映射「币种」和「原币金额」。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {GENERIC_CSV_FIELD_DEFS.map((def) => {
              const current = preview.columnMapping[def.field];
              const value = typeof current === "number" ? String(current) : "";
              return (
                <label key={def.field} className="block text-xs">
                  <span className="font-medium text-[var(--lp-ink-secondary)]">
                    {def.label}
                    {def.required && <span className="text-[var(--lp-danger-fg)] ml-0.5">*</span>}
                  </span>
                  {def.hint && (
                    <span className="ml-1 text-xs text-[var(--lp-ink-muted)]">({def.hint})</span>
                  )}
                  <select
                    aria-label={`映射字段 ${def.label}`}
                    value={value}
                    disabled={loading}
                    onChange={(e) => {
                      const next = e.target.value === "" ? null : Number(e.target.value);
                      onMappingChange(def.field, next);
                    }}
                    className="mt-1 w-full h-9 px-2.5 rounded-[var(--lp-radius-sm)] border border-[var(--lp-hairline-strong)] bg-[var(--lp-canvas)] text-xs text-[var(--lp-ink-primary)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)]"
                  >
                    <option value="">不导入</option>
                    {preview.headers.map((header, idx) => {
                      const sample = sampleRow[idx]?.trim();
                      const previewText = sample ? ` (${sample.slice(0, 14)}${sample.length > 14 ? "…" : ""})` : "";
                      return (
                        <option key={`${idx}-${header}`} value={idx}>
                          第 {idx + 1} 列：{header || "(空表头)"}
                          {previewText}
                        </option>
                      );
                    })}
                  </select>
                </label>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-accent-soft)] px-4 py-3 text-xs text-[var(--lp-ink-primary)]">
          已按本工具标准导出表头自动完成列映射（共 {preview.headers.length} 列）。
          {preview.targetType === "subscription" &&
            " 订阅 CSV 仅导入订阅记录本身，扣款历史将在后续由系统自动生成。"}
        </div>
      )}

      {/* Unmatched Categories Resolution */}
      {preview.unmatchedCategories.length > 0 && (
        <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-warning-bg)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--lp-ink-primary)]">
                未匹配分类处理（{preview.unmatchedCategories.length} 个）
              </h3>
              <p className="text-xs text-[var(--lp-ink-secondary)] mt-0.5">
                以下分类名称在当前系统中不存在，可选择在导入时自动新建或归入「其他」。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => onBulkCategoryAction("fallback")}
                className="px-2.5 py-1 rounded-[var(--lp-radius-xs)] text-xs font-medium bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface-hover)] cursor-pointer"
              >
                全部归入「其他」
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => onBulkCategoryAction("create")}
                className="px-2.5 py-1 rounded-[var(--lp-radius-xs)] text-xs font-medium lp-btn-primary cursor-pointer"
              >
                全部新建分类
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {preview.unmatchedCategories.map((cat, idx) => (
              <div
                key={`${idx}-${cat.name}`}
                className="flex items-center justify-between gap-3 rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--lp-ink-primary)] truncate">{cat.name}</div>
                  <div className="text-xs text-[var(--lp-ink-secondary)]">
                    共 {cat.count} 条记录
                    {!cat.validForCreate && cat.validationError && (
                      <span className="ml-1 text-[var(--lp-danger-fg)]">· {cat.validationError}</span>
                    )}
                  </div>
                </div>
                <select
                  aria-label={`未匹配分类 ${cat.name} 处理方式`}
                  value={cat.action}
                  disabled={loading}
                  onChange={(e) => onCategoryActionChange(cat.name, e.target.value as CategoryAction)}
                  className="h-8 px-2 rounded-[var(--lp-radius-xs)] border border-[var(--lp-hairline-strong)] bg-[var(--lp-canvas)] text-xs text-[var(--lp-ink-primary)] shrink-0"
                >
                  <option value="fallback">归入「其他」</option>
                  <option value="create" disabled={!cat.validForCreate}>
                    新建分类「{cat.name.slice(0, 10)}」
                  </option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
