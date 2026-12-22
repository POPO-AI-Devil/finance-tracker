import { CsvInputError } from "./decode";

export const DEFAULT_CSV_IMPORT_MAX_ROWS = 20_000;
export const MAX_CSV_COLUMNS = 64;
export const MAX_CSV_CELL_LENGTH = 4096;

export function getCsvImportMaxRows(raw: string | undefined = process.env.CSV_IMPORT_MAX_ROWS): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return DEFAULT_CSV_IMPORT_MAX_ROWS;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_CSV_IMPORT_MAX_ROWS;
  }
  return parsed;
}

export interface ParsedCsvRow {
  rowNumber: number;
  lineNumber: number;
  cells: string[];
}

export interface ParsedCsvTable {
  headers: string[];
  rows: ParsedCsvRow[];
}

function isBlankRow(cells: string[]): boolean {
  return cells.length === 1 && cells[0].trim() === "";
}

export interface CsvParseLimits {
  maxColumns?: number;
  maxCellLength?: number;
}

/**
 * Parses RFC 4180 CSV text supporting quoted fields, escaped double-quotes (""),
 * embedded newlines inside quotes, and CRLF / LF / CR line endings.
 */
export function parseCsvText(
  rawText: string,
  maxRows: number = getCsvImportMaxRows(),
  limits: CsvParseLimits = {},
): ParsedCsvTable {
  const maxColumns = limits.maxColumns ?? MAX_CSV_COLUMNS;
  const maxCellLength = limits.maxCellLength ?? MAX_CSV_CELL_LENGTH;

  if (rawText.includes("\0")) {
    throw new CsvInputError("CSV 内容包含非法 NUL 空字节");
  }

  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  if (!text.trim()) {
    throw new CsvInputError("CSV 文件内容为空");
  }

  const rawRecords: Array<{ lineNumber: number; cells: string[] }> = [];
  const pushRecord = (cells: string[], startLine: number) => {
    if (isBlankRow(cells)) return;
    if (rawRecords.length > maxRows) {
      throw new CsvInputError(
        `CSV 数据行数超过最大限制（最多 ${maxRows} 行），请拆分文件后分批导入`,
      );
    }
    rawRecords.push({ lineNumber: startLine, cells });
  };

  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let justClosedQuote = false;
  let fieldStarted = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  const appendCell = (chunk: string) => {
    if (cell.length + chunk.length > maxCellLength) {
      throw new CsvInputError(
        `第 ${rowStartLine} 行存在超过最大长度限制（${maxCellLength} 字符）的单元格`,
      );
    }
    cell += chunk;
  };

  const pushCell = () => {
    if (row.length >= maxColumns) {
      throw new CsvInputError(
        `第 ${rowStartLine} 行列数超过最大限制（最多 ${maxColumns} 列）`,
      );
    }
    row.push(cell);
    cell = "";
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          appendCell('"');
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        if (ch === "\n") {
          lineNumber += 1;
        } else if (ch === "\r") {
          if (text[i + 1] === "\n") {
            appendCell("\r\n");
            i += 1;
            lineNumber += 1;
            continue;
          }
          lineNumber += 1;
        }
        appendCell(ch);
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ",") {
        pushCell();
        justClosedQuote = false;
        fieldStarted = false;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") {
          i += 1;
        }
        pushCell();
        pushRecord(row, rowStartLine);
        row = [];
        justClosedQuote = false;
        fieldStarted = false;
        lineNumber += 1;
        rowStartLine = lineNumber;
        continue;
      }
      throw new CsvInputError(`第 ${lineNumber} 行引号格式无效：闭合引号后只能出现逗号或换行`);
    }

    if (ch === '"') {
      if (fieldStarted) {
        throw new CsvInputError(`第 ${lineNumber} 行引号格式无效：未加引号的字段内不能出现引号`);
      }
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ",") {
      pushCell();
      fieldStarted = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      pushCell();
      pushRecord(row, rowStartLine);
      row = [];
      fieldStarted = false;
      lineNumber += 1;
      rowStartLine = lineNumber;
      continue;
    }

    appendCell(ch);
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new CsvInputError(`第 ${rowStartLine} 行存在未闭合的引号`);
  }

  if (fieldStarted || justClosedQuote || row.length > 0) {
    pushCell();
    pushRecord(row, rowStartLine);
  }

  if (rawRecords.length === 0) {
    throw new CsvInputError("CSV 文件未包含有效表头");
  }

  const headers = rawRecords[0].cells.map((h) => h.trim());
  if (headers.every((h) => h === "")) {
    throw new CsvInputError("CSV 表头不能为空");
  }

  const rows: ParsedCsvRow[] = rawRecords.slice(1).map((record, index) => {
    const padded =
      record.cells.length < headers.length
        ? [...record.cells, ...Array<string>(headers.length - record.cells.length).fill("")]
        : record.cells;
    return {
      rowNumber: index + 1,
      lineNumber: record.lineNumber,
      cells: padded,
    };
  });

  return { headers, rows };
}
