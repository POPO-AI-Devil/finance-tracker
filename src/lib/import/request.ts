import type { CsvEncodingOption } from "./decode";
import { GENERIC_CSV_FIELD_DEFS, type ColumnMapping } from "./mapping";
import { getCsvImportMaxRows } from "./parse";
import type { CsvImportOptions } from "./preview";
import type { CategoryAction } from "./rows";

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

export interface ParsedCsvImportRequest {
  options: CsvImportOptions;
  confirm: boolean;
  skipErrorRows: boolean;
}

export function parseCsvImportRequestBody(
  raw: unknown,
): { ok: true; data: ParsedCsvImportRequest } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体必须为 JSON 对象" };
  }

  const csvBase64 = typeof raw.csvBase64 === "string" ? raw.csvBase64 : undefined;
  const csvText = typeof raw.csvText === "string" ? raw.csvText : undefined;
  if (raw.csvBase64 !== undefined && typeof raw.csvBase64 !== "string") {
    return { ok: false, error: "csvBase64 必须为字符串" };
  }
  if (raw.csvText !== undefined && typeof raw.csvText !== "string") {
    return { ok: false, error: "csvText 必须为字符串" };
  }
  if (!csvBase64?.trim() && !csvText?.trim()) {
    return { ok: false, error: "请提供 csvBase64 或 csvText 文件内容" };
  }

  let encoding: CsvEncodingOption = "auto";
  if (raw.encoding !== undefined) {
    if (raw.encoding !== "auto" && raw.encoding !== "utf-8" && raw.encoding !== "gbk") {
      return { ok: false, error: "不支持的文件编码选项（支持 auto、utf-8、gbk）" };
    }
    encoding = raw.encoding;
  }

  let columnMapping: ColumnMapping | undefined;
  if (raw.columnMapping !== undefined) {
    if (!isPlainRecord(raw.columnMapping)) {
      return { ok: false, error: "columnMapping 格式无效" };
    }
    columnMapping = {};
    const validFields = new Set(GENERIC_CSV_FIELD_DEFS.map((d) => d.field));
    for (const [key, value] of Object.entries(raw.columnMapping)) {
      if (!validFields.has(key as keyof ColumnMapping)) continue;
      if (value === null) {
        columnMapping[key as keyof ColumnMapping] = null;
      } else if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        columnMapping[key as keyof ColumnMapping] = value;
      } else {
        return { ok: false, error: `列映射字段 ${key} 的列索引无效` };
      }
    }
  }

  let categoryActions: Map<string, CategoryAction> | undefined;
  if (raw.categoryActions !== undefined) {
    if (!isPlainRecord(raw.categoryActions)) {
      return { ok: false, error: "categoryActions 格式无效" };
    }
    categoryActions = new Map<string, CategoryAction>();
    for (const [catName, action] of Object.entries(raw.categoryActions)) {
      if (action !== "create" && action !== "fallback") {
        return { ok: false, error: `分类「${catName}」的处理策略无效` };
      }
      categoryActions.set(catName, action);
    }
  }

  let forceImportRows: number[] | undefined;
  if (raw.forceImportRows !== undefined) {
    if (!Array.isArray(raw.forceImportRows)) {
      return { ok: false, error: "forceImportRows 必须为数组" };
    }
    const maxRows = getCsvImportMaxRows();
    if (raw.forceImportRows.length > maxRows) {
      return {
        ok: false,
        error: `forceImportRows 数组长度不能超过最大导入行数（${maxRows}）`,
      };
    }
    forceImportRows = [];
    for (const item of raw.forceImportRows) {
      if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 1) {
        return { ok: false, error: "forceImportRows 元素必须为正整数行号" };
      }
      forceImportRows.push(item);
    }
  }

  if (
    raw.forceImportAllDuplicates !== undefined &&
    typeof raw.forceImportAllDuplicates !== "boolean"
  ) {
    return { ok: false, error: "forceImportAllDuplicates 必须为布尔值" };
  }
  if (raw.skipErrorRows !== undefined && typeof raw.skipErrorRows !== "boolean") {
    return { ok: false, error: "skipErrorRows 必须为布尔值" };
  }

  return {
    ok: true,
    data: {
      options: {
        csvBase64,
        csvText,
        encoding,
        columnMapping,
        categoryActions,
        forceImportRows,
        forceImportAllDuplicates: raw.forceImportAllDuplicates === true,
      },
      confirm: raw.confirm === true,
      skipErrorRows: raw.skipErrorRows === true,
    },
  };
}
