import { describe, expect, it } from "vitest";
import { normalizeCsvDate, parseCsvAmount } from "./amount";

describe("CSV amount and date normalization", () => {
  it("parses thousands separators and currency symbols (¥, ￥, $)", () => {
    expect(parseCsvAmount("68.50")).toEqual({
      kind: "positive",
      cents: 6850,
      cleanedNumber: "68.50",
    });
    expect(parseCsvAmount("1,234.56")).toEqual({
      kind: "positive",
      cents: 123456,
      cleanedNumber: "1,234.56",
    });
    expect(parseCsvAmount("¥1,234.56")).toEqual({
      kind: "positive",
      cents: 123456,
      cleanedNumber: "1,234.56",
    });
    expect(parseCsvAmount("￥ 88.5")).toEqual({
      kind: "positive",
      cents: 8850,
      cleanedNumber: "88.5",
    });
    expect(parseCsvAmount("$20.00")).toEqual({
      kind: "positive",
      cents: 2000,
      cleanedNumber: "20.00",
    });
    expect(parseCsvAmount("+1,000")).toEqual({
      kind: "positive",
      cents: 100000,
      cleanedNumber: "1,000",
    });
  });

  it("identifies negative amounts as refunds across symbol placements", () => {
    expect(parseCsvAmount("-68.50")).toEqual({
      kind: "refund",
      cents: -6850,
      absCents: 6850,
      cleanedNumber: "68.50",
    });
    expect(parseCsvAmount("-¥1,234.56")).toEqual({
      kind: "refund",
      cents: -123456,
      absCents: 123456,
      cleanedNumber: "1,234.56",
    });
    expect(parseCsvAmount("¥-120.00")).toEqual({
      kind: "refund",
      cents: -12000,
      absCents: 12000,
      cleanedNumber: "120.00",
    });
    expect(parseCsvAmount("-$19.99")).toEqual({
      kind: "refund",
      cents: -1999,
      absCents: 1999,
      cleanedNumber: "19.99",
    });
    expect(parseCsvAmount("$-19.99")).toEqual({
      kind: "refund",
      cents: -1999,
      absCents: 1999,
      cleanedNumber: "19.99",
    });
  });

  it("distinguishes empty, zero, and malformed amounts", () => {
    expect(parseCsvAmount("   ")).toEqual({ kind: "empty" });
    expect(parseCsvAmount("0.00")).toEqual({ kind: "zero", cleanedNumber: "0.00" });
    expect(parseCsvAmount("-0.00")).toEqual({ kind: "zero", cleanedNumber: "0.00" });

    for (const bad of ["abc", "1,23", "-1,23", "12.345", "¥$10", "+-10", "12 34"]) {
      expect(parseCsvAmount(bad)).toEqual({ kind: "invalid" });
    }
  });

  it("normalizes slash/dot dates and timestamp suffixes while keeping invalid calendar strings for validation", () => {
    expect(normalizeCsvDate("2026-12-22")).toBe("2026-12-22");
    expect(normalizeCsvDate("2026/12/5")).toBe("2026-12-05");
    expect(normalizeCsvDate("2026.1.9")).toBe("2026-01-09");
    expect(normalizeCsvDate("2026/12/5 14:30:00")).toBe("2026-12-05");
    expect(normalizeCsvDate("2026/12/5 9:30:00")).toBe("2026-12-05");
    expect(normalizeCsvDate("2026/12/5 25:30:00")).toBe("2026/12/5 25:30:00");
    expect(normalizeCsvDate("2026-12-05T08:15:00Z")).toBe("2026-12-05");
    expect(normalizeCsvDate("2026/2/29")).toBe("2026-02-29");
    expect(normalizeCsvDate("not-a-date")).toBe("not-a-date");
  });
});
