import { describe, expect, it } from "vitest";
import { parseCsvText } from "./parse";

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
});
