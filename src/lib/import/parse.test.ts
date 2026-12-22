import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CSV_IMPORT_MAX_ROWS,
  getCsvImportMaxRows,
  MAX_CSV_CELL_LENGTH,
  MAX_CSV_COLUMNS,
  parseCsvText,
} from "./parse";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("RFC 4180 CSV parser", () => {
  it("parses quoted commas, escaped double quotes, and embedded newlines", () => {
    const csv = [
      "名称,金额,日期,备注",
      '"咖啡, 拿铁",38.50,2026-12-01,"含""双引号""备注"',
      '"多行\n商品",120.00,2026-12-02,"第一行\n第二行\r\n第三行"',
      "普通商品,15.00,2026-12-03,",
      "",
    ].join("\r\n");

    const parsed = parseCsvText(csv);
    expect(parsed.headers).toEqual(["名称", "金额", "日期", "备注"]);
    expect(parsed.rows).toEqual([
      {
        rowNumber: 1,
        lineNumber: 2,
        cells: ["咖啡, 拿铁", "38.50", "2026-12-01", '含"双引号"备注'],
      },
      {
        rowNumber: 2,
        lineNumber: 3,
        cells: ["多行\n商品", "120.00", "2026-12-02", "第一行\n第二行\r\n第三行"],
      },
      {
        rowNumber: 3,
        lineNumber: 7,
        cells: ["普通商品", "15.00", "2026-12-03", ""],
      },
    ]);
  });

  it("pads short rows and ignores leading BOM and blank lines", () => {
    const csv = "\uFEFF名称,金额,分类\n早餐,12.00\n\n晚餐,25.00,餐饮\n";
    const parsed = parseCsvText(csv);
    expect(parsed.headers).toEqual(["名称", "金额", "分类"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].cells).toEqual(["早餐", "12.00", ""]);
    expect(parsed.rows[1].cells).toEqual(["晚餐", "25.00", "餐饮"]);
  });

  it("rejects unclosed quotes and malformed quotes cleanly", () => {
    expect(() => parseCsvText('名称,金额\n"未闭合,10.00')).toThrow(/未闭合/);
    expect(() => parseCsvText('名称,金额\n"abc"def,10.00')).toThrow(/引号格式无效/);
    expect(() => parseCsvText('名称,金额\nabc"def,10.00')).toThrow(/引号格式无效/);
    expect(() => parseCsvText("   ")).toThrow(/为空/);
  });

  it("enforces configurable CSV_IMPORT_MAX_ROWS with default 20000", () => {
    expect(getCsvImportMaxRows(undefined)).toBe(DEFAULT_CSV_IMPORT_MAX_ROWS);
    expect(getCsvImportMaxRows("0")).toBe(DEFAULT_CSV_IMPORT_MAX_ROWS);
    expect(getCsvImportMaxRows("-5")).toBe(DEFAULT_CSV_IMPORT_MAX_ROWS);
    expect(getCsvImportMaxRows("abc")).toBe(DEFAULT_CSV_IMPORT_MAX_ROWS);
    vi.stubEnv("CSV_IMPORT_MAX_ROWS", "3");
    expect(getCsvImportMaxRows()).toBe(3);

    const threeRows = "名称,金额\nA,1\nB,2\nC,3\n";
    expect(parseCsvText(threeRows).rows).toHaveLength(3);

    const fourRows = "名称,金额\nA,1\nB,2\nC,3\nD,4\n";
    expect(() => parseCsvText(fourRows)).toThrow(/最多 3 行/);
  });

  it("enforces max column count (64), max cell length (4096), and rejects NUL characters", () => {
    expect(MAX_CSV_COLUMNS).toBe(64);
    expect(MAX_CSV_CELL_LENGTH).toBe(4096);

    const cols64 = Array.from({ length: 64 }, (_, i) => `c${i + 1}`).join(",");
    const vals64 = Array.from({ length: 64 }, (_, i) => String(i)).join(",");
    expect(parseCsvText(`${cols64}\n${vals64}`).headers).toHaveLength(64);

    const cols65 = Array.from({ length: 65 }, (_, i) => `c${i + 1}`).join(",");
    expect(() => parseCsvText(`${cols65}\n1`)).toThrow(/最多 64 列/);
    expect(() => parseCsvText(`${cols64}\n${vals64},extra`)).toThrow(/最多 64 列/);

    const maxCell = "a".repeat(4096);
    expect(parseCsvText(`名称,备注\n商品,${maxCell}`).rows[0].cells[1]).toHaveLength(4096);
    expect(parseCsvText(`名称,备注\n商品,"${maxCell}"`).rows[0].cells[1]).toHaveLength(4096);

    const overCell = "a".repeat(4097);
    expect(() => parseCsvText(`名称,备注\n商品,${overCell}`)).toThrow(/4096 字符/);
    expect(() => parseCsvText(`名称,备注\n商品,"${overCell}"`)).toThrow(/4096 字符/);
    expect(() => parseCsvText("名称,备注\n商品,abc\x00def")).toThrow(/NUL/);
  });
});
