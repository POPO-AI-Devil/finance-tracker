import { parseYuanToCents } from "@/lib/finance";

export type ParsedCsvAmount =
  | { kind: "empty" }
  | { kind: "positive"; cents: number; cleanedNumber: string }
  | { kind: "refund"; cents: number; absCents: number; cleanedNumber: string }
  | { kind: "zero"; cleanedNumber: string }
  | { kind: "invalid" };

const AMOUNT_TOKEN_RE = /^(?:([+-])\s*)?(?:([¥￥$])\s*)?(?:([+-])\s*)?(.+)$/;
const VALID_TIME_SUFFIX_RE =
  /^(.*?)(?:[T\s]+(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/;
const DATE_PARTS_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;

/**
 * Parses CSV currency amounts supporting thousands separators, ¥/￥/$ symbols,
 * and leading/post-symbol +/- signs. Negative amounts (> 0 magnitude) are returned
 * as `refund` so callers can list and skip them by default.
 */
export function parseCsvAmount(raw: string): ParsedCsvAmount {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: "empty" };
  }

  const match = AMOUNT_TOKEN_RE.exec(trimmed);
  if (!match) {
    return { kind: "invalid" };
  }

  const [, preSign, , postSign, rawNumeric] = match;
  if (preSign && postSign) {
    return { kind: "invalid" };
  }

  const sign = preSign ?? postSign ?? "+";
  const cleanedNumber = rawNumeric.trim();
  if (!cleanedNumber || /^[+\-¥￥$]/.test(cleanedNumber)) {
    return { kind: "invalid" };
  }

  const absCents = parseYuanToCents(cleanedNumber);
  if (absCents === null) {
    return { kind: "invalid" };
  }

  if (absCents === 0) {
    return { kind: "zero", cleanedNumber };
  }

  if (sign === "-") {
    return {
      kind: "refund",
      cents: -absCents,
      absCents,
      cleanedNumber,
    };
  }

  return {
    kind: "positive",
    cents: absCents,
    cleanedNumber,
  };
}

/**
 * Normalizes common CSV date strings (e.g. `2026/12/5`, `2026-12-05 14:30:00`) to `YYYY-MM-DD`,
 * leaving calendar validity checks to `src/lib/validation.ts`.
 */
export function normalizeCsvDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const timeMatch = VALID_TIME_SUFFIX_RE.exec(trimmed);
  const datePart = (timeMatch ? timeMatch[1] : trimmed).trim();
  const partsMatch = DATE_PARTS_RE.exec(datePart);
  if (!partsMatch) {
    return trimmed;
  }

  const [, year, month, day] = partsMatch;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}
