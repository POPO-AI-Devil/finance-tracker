import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { decodeBase64Csv, decodeCsvBuffer, decodeCsvInput } from "./decode";

describe("CSV encoding detection and decoding", () => {
  it("decodes UTF-8 without BOM and with BOM cleanly", () => {
    const content = "名称,金额(元),日期\n咖啡,32.50,2026-12-22\n";
    const plain = decodeCsvBuffer(Buffer.from(content, "utf-8"));
    expect(plain).toEqual({ text: content, detectedEncoding: "utf-8" });

    const withBom = decodeCsvBuffer(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(content, "utf-8")]));
    expect(withBom).toEqual({ text: content, detectedEncoding: "utf-8-bom" });
  });

  it("auto-detects and decodes GBK CSV buffers via iconv-lite", () => {
    const content = "名称,金额,日期,分类,备注\n招商银行消费,￥1,234.56,2026-12-01,餐饮,午饭\n";
    const gbkBuffer = iconv.encode(content, "gbk");

    const decoded = decodeCsvBuffer(gbkBuffer, "auto");
    expect(decoded.detectedEncoding).toBe("gbk");
    expect(decoded.text).toBe(content);

    // Explicit utf-8 rejects GBK bytes with helpful message
    expect(() => decodeCsvBuffer(gbkBuffer, "utf-8")).toThrow(/UTF-8/);
  });

  it("supports explicit GBK override, base64 data URLs, and validates padding/charset", () => {
    const content = "名称,金额\n地铁,5.00\n";
    const gbkBuffer = iconv.encode(content, "gbk");
    const dataUrl = `data:text/csv;base64,${gbkBuffer.toString("base64")}`;

    const decoded = decodeCsvInput({ csvBase64: dataUrl, encoding: "gbk" });
    expect(decoded).toEqual({ text: content, detectedEncoding: "gbk" });

    expect(() => decodeBase64Csv("not!valid@base64")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("ab=cd===")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("====")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("abc")).toThrow(/Base64/);
    expect(() => decodeCsvBuffer(Buffer.alloc(0))).toThrow(/为空/);
  });

  it("decodes a 9MB CSV payload without Base64 regex stack overflow", () => {
    const row = "咖啡拿铁,38.50,2026-12-22,餐饮,线下,Manner,CNY,38.50,微信,测试备注\n";
    const repeatCount = Math.ceil((9 * 1024 * 1024) / Buffer.byteLength(row, "utf-8"));
    const rawCsv = `名称,金额,日期,分类,渠道,服务商,币种,原币金额,支付方式,备注\n${row.repeat(repeatCount)}`;
    const rawBuffer = Buffer.from(rawCsv, "utf-8");
    expect(rawBuffer.byteLength).toBeGreaterThanOrEqual(9 * 1024 * 1024);

    const base64 = rawBuffer.toString("base64");
    const decoded = decodeCsvInput({ csvBase64: base64 });
    expect(decoded.detectedEncoding).toBe("utf-8");
    expect(decoded.text.length).toBe(rawCsv.length);
  });

  it("decodes csvText input and strips leading UTF-8 BOM", () => {
    const res = decodeCsvInput({ csvText: "\uFEFF名称,金额\n茶,18.00" });
    expect(res).toEqual({ text: "名称,金额\n茶,18.00", detectedEncoding: "utf-8-bom" });
  });
});
