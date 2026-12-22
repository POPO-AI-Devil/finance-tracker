import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { validateCsvFileMeta, validateCsvHeaderBytes } from "@/lib/file-validation";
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

  it("supports explicit GBK override, whitelisted base64 data URLs, and validates padding/charset", () => {
    const content = "名称,金额\n地铁,5.00\n";
    const gbkBuffer = iconv.encode(content, "gbk");

    for (const mime of ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain"]) {
      const dataUrl = `data:${mime};charset=gbk;base64,${gbkBuffer.toString("base64")}`;
      const decoded = decodeCsvInput({ csvBase64: dataUrl, encoding: "gbk" });
      expect(decoded).toEqual({ text: content, detectedEncoding: "gbk" });
    }

    const csvBase64 = Buffer.from(content, "utf-8").toString("base64");
    for (const badMime of ["application/pdf", "image/png", "text/html", "application/octet-stream"]) {
      expect(() => decodeBase64Csv(`data:${badMime};base64,${csvBase64}`)).toThrow(/Data URL/);
    }
    expect(() => decodeBase64Csv("data:text/csv,a,b")).toThrow(/Data URL/);

    expect(() => decodeBase64Csv("not!valid@base64")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("ab=cd===")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("====")).toThrow(/Base64/);
    expect(() => decodeBase64Csv("abc")).toThrow(/Base64/);
    expect(() => decodeCsvBuffer(Buffer.alloc(0))).toThrow(/为空/);
  });

  it("rejects NUL bytes, UTF-16/32 BOMs, binary file magic headers, and control-heavy binary payloads", () => {
    // NUL bytes rejected across auto / utf-8 / gbk / csvText
    const withNul = Buffer.from("名称,金额\x00\n咖啡,10\n", "utf-8");
    expect(() => decodeCsvBuffer(withNul, "auto")).toThrow();
    expect(() => decodeCsvBuffer(withNul, "utf-8")).toThrow();
    expect(() => decodeCsvBuffer(withNul, "gbk")).toThrow();
    expect(() => decodeCsvInput({ csvText: "名称,金额\x00\n咖啡,10\n" })).toThrow(/NUL/);

    // UTF-16 / UTF-32 BOMs
    for (const bom of [
      Buffer.from([0xfe, 0xff, 0x00, 0x41]),
      Buffer.from([0xff, 0xfe, 0x41, 0x00]),
      Buffer.from([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x41]),
      Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]),
    ]) {
      expect(() => decodeCsvBuffer(bom, "auto")).toThrow(/BOM/);
    }

    // Common binary magics
    const peHeader = Buffer.alloc(68, 0x41);
    peHeader[0] = 0x4d;
    peHeader[1] = 0x5a;
    peHeader.writeUInt32LE(64, 60);
    peHeader.write("PE\0\0", 64, "ascii");

    const binaryPayloads: Buffer[] = [
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]), // PNG
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]), // JPEG
      Buffer.from("GIF89a\x01\x01\x02", "latin1"), // GIF
      Buffer.from("RIFF1234WEBP", "latin1"), // WebP
      Buffer.from("%PDF-1.7\n1 0 obj\n", "latin1"), // PDF
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x01]), // ZIP
      Buffer.from([0x1f, 0x8b, 0x08, 0x01, 0x02]), // GZIP
      Buffer.from("SQLite format 3\0test", "latin1"), // SQLite
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), // ELF
      Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x01]), // Mach-O
      Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x01, 0x02]), // Mach-O Fat
      Buffer.from([0x4d, 0x5a, 0x90, 0x01, 0x02]), // PE MZ\x90
      peHeader,
    ];
    for (const payload of binaryPayloads) {
      expect(() => decodeCsvBuffer(payload, "auto")).toThrow();
    }

    // Legitimate CSV whose header starts with "MZ" text must still succeed
    expect(decodeCsvBuffer(Buffer.from("MZ,金额,日期\n测试,10,2026-12-22\n", "utf-8")).text).toContain("MZ,金额");

    // Non-UTF-8 control-heavy binary bytes must NOT silently fall back to GBK
    const randomLikeNoNul = Buffer.from([
      0x81, 0x30, 0x01, 0x02, 0x03, 0x04, 0x82, 0x31, 0x05, 0x06, 0x1b, 0x7f,
      0x83, 0x32, 0x07, 0x08, 0x0e, 0x0f, 0x11, 0x12,
    ]);
    expect(() => decodeCsvBuffer(randomLikeNoNul, "auto")).toThrow(/控制字符|二进制/);

    // Valid UTF-8 containing excessive control characters is also rejected in auto mode
    const controlHeavyUtf8 = Buffer.from("a,b\n" + "\x01\x02\x03\x04\x05\x06", "utf-8");
    expect(() => decodeCsvBuffer(controlHeavyUtf8, "auto")).toThrow(/控制字符|二进制/);
  });

  it("validates CSV file extension, MIME whitelist, size, and header bytes for frontend selection", () => {
    expect(validateCsvFileMeta({ name: "bills.CSV", type: "text/csv", size: 100 }, 1024)).toBeNull();
    expect(validateCsvFileMeta({ name: "bills.csv", type: "", size: 100 }, 1024)).toBeNull();
    expect(validateCsvFileMeta({ name: "bills.csv", type: "application/vnd.ms-excel", size: 100 }, 1024)).toBeNull();
    expect(validateCsvFileMeta({ name: "bills.xlsx", type: "text/csv", size: 100 }, 1024)).toMatch(/\.csv/);
    expect(validateCsvFileMeta({ name: "bills.csv", type: "application/pdf", size: 100 }, 1024)).toMatch(/MIME/);
    expect(validateCsvFileMeta({ name: "bills.csv", type: "text/csv", size: 0 }, 1024)).toMatch(/为空/);
    expect(validateCsvFileMeta({ name: "bills.csv", type: "text/csv", size: 2048 }, 1024)).toMatch(/超过/);
    expect(validateCsvHeaderBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toMatch(/PDF/);
    expect(validateCsvHeaderBytes(new TextEncoder().encode("名称,金额\n咖啡,10"))).toBeNull();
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
