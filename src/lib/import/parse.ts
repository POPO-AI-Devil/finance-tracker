export const DEFAULT_CSV_IMPORT_MAX_ROWS = 20_000;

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

/**
 * Parses RFC 4180 CSV text supporting quoted fields, escaped double-quotes (""),
 * embedded newlines inside quotes, and CRLF / LF / CR line endings.
 */
export function parseCsvText(
  rawText: string,
  maxRows: number = getCsvImportMaxRows(),
): ParsedCsvTable {
  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  if (!text.trim()) {
    throw new Error("CSV 文件内容为空");
  }

  const rawRecords: Array<{ lineNumber: number; cells: string[] }> = [];
  const pushRecord = (cells: string[], startLine: number) => {
    if (isBlankRow(cells)) return;
    if (rawRecords.length > maxRows) {
      throw new Error(`CSV 数据行数超过最大限制（最多 ${maxRows} 行），请拆分文件后分批导入`);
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

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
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
            cell += "\r\n";
            i += 1;
            lineNumber += 1;
            continue;
          }
          lineNumber += 1;
        }
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ",") {
        row.push(cell);
        cell = "";
        justClosedQuote = false;
        fieldStarted = false;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") {
          i += 1;
        }
        row.push(cell);
        pushRecord(row, rowStartLine);
        row = [];
        cell = "";
        justClosedQuote = false;
        fieldStarted = false;
        lineNumber += 1;
        rowStartLine = lineNumber;
        continue;
      }
      throw new Error(`第 ${lineNumber} 行引号格式无效：闭合引号后只能出现逗号或换行`);
    }

    if (ch === '"') {
      if (fieldStarted) {
        throw new Error(`第 ${lineNumber} 行引号格式无效：未加引号的字段内不能出现引号`);
      }
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ",") {
      row.push(cell);
      cell = "";
      fieldStarted = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell);
      pushRecord(row, rowStartLine);
      row = [];
      cell = "";
      fieldStarted = false;
      lineNumber += 1;
      rowStartLine = lineNumber;
      continue;
    }

    cell += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new Error(`第 ${rowStartLine} 行存在未闭合的引号`);
  }

  if (fieldStarted || justClosedQuote || row.length > 0) {
    row.push(cell);
    pushRecord(row, rowStartLine);
  }

  if (rawRecords.length === 0) {
    throw new Error("CSV 文件未包含有效表头");
  }

  const headers = rawRecords[0].cells.map((h) => h.trim());
  if (headers.every((h) => h === "")) {
    throw new Error("CSV 表头不能为空");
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
