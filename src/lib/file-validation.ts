export const CSV_ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "text/plain",
]);

export const JSON_ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "text/json",
  "text/plain",
]);

export const SQLITE_MAGIC_BYTES: readonly number[] = [
  0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66,
  0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00,
];

const MACH_O_MAGICS: ReadonlyArray<readonly number[]> = [
  [0xfe, 0xed, 0xfa, 0xce],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
  [0xbe, 0xba, 0xfe, 0xca],
  [0xca, 0xfe, 0xba, 0xbf],
  [0xbf, 0xba, 0xfe, 0xca],
];

const ZIP_MAGICS: ReadonlyArray<readonly number[]> = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function isPeExecutableHeader(bytes: Uint8Array, strictMz: boolean): boolean {
  if (!startsWithBytes(bytes, [0x4d, 0x5a])) return false;
  if (strictMz) return true;
  if (bytes.length === 2) return true;
  const third = bytes[2];
  if (third === 0x90) return true;
  if (third < 0x20 && third !== 0x09 && third !== 0x0a && third !== 0x0d) return true;
  if (bytes.length >= 64) {
    const lfanew =
      (bytes[60] | (bytes[61] << 8) | (bytes[62] << 16) | (bytes[63] << 24)) >>> 0;
    if (lfanew >= 4 && lfanew + 4 <= bytes.length) {
      if (startsWithBytes(bytes, [0x50, 0x45, 0x00, 0x00], lfanew)) {
        return true;
      }
    }
  }
  return false;
}

export function normalizeMimeType(rawType: string | undefined): string {
  return (rawType ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Inspects file bytes for UTF-16/32 BOMs, common binary magic signatures, and NUL bytes.
 * Returns a human-readable label when disallowed binary content is detected, or null if clean.
 */
export function detectBinaryOrBomKind(
  bytes: Uint8Array,
  options?: { strictMz?: boolean },
): string | null {
  if (startsWithBytes(bytes, SQLITE_MAGIC_BYTES)) {
    return "SQLite 数据库";
  }
  if (startsWithBytes(bytes, [0x00, 0x00, 0xfe, 0xff])) {
    return "UTF-32 BE BOM";
  }
  if (startsWithBytes(bytes, [0xff, 0xfe, 0x00, 0x00])) {
    return "UTF-32 LE BOM";
  }
  if (startsWithBytes(bytes, [0xfe, 0xff])) {
    return "UTF-16 BE BOM";
  }
  if (startsWithBytes(bytes, [0xff, 0xfe])) {
    return "UTF-16 LE BOM";
  }
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "PNG 图片";
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return "JPEG 图片";
  }
  if (
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "GIF 图片";
  }
  if (
    bytes.length >= 12 &&
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "WebP 图片";
  }
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46])) {
    return "PDF 文档";
  }
  if (ZIP_MAGICS.some((magic) => startsWithBytes(bytes, magic))) {
    return "ZIP 压缩包";
  }
  if (startsWithBytes(bytes, [0x1f, 0x8b])) {
    return "GZIP 压缩文件";
  }
  if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return "ELF 可执行文件";
  }
  if (MACH_O_MAGICS.some((magic) => startsWithBytes(bytes, magic))) {
    return "Mach-O 可执行文件";
  }
  if (isPeExecutableHeader(bytes, Boolean(options?.strictMz))) {
    return "PE 可执行文件";
  }
  if (bytes.includes(0x00)) {
    return "NUL 空字节";
  }
  return null;
}

function formatSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateCsvFileMeta(
  file: { name: string; type: string; size: number },
  maxBytes: number,
): string | null {
  if (!file.name.trim().toLowerCase().endsWith(".csv")) {
    return "仅支持扩展名为 .csv 的文件";
  }
  const mime = normalizeMimeType(file.type);
  if (mime && !CSV_ALLOWED_MIME_TYPES.has(mime)) {
    return `不支持的文件 MIME 类型（${mime}），请选择有效的 CSV 文件`;
  }
  if (file.size === 0) {
    return "所选 CSV 文件为空";
  }
  if (file.size > maxBytes) {
    return `文件大小（${formatSizeLabel(file.size)}）超过最大请求限制（${formatSizeLabel(maxBytes)}）`;
  }
  return null;
}

export function validateCsvHeaderBytes(bytes: Uint8Array): string | null {
  const kind = detectBinaryOrBomKind(bytes);
  if (kind) {
    return `文件校验失败：检测到 ${kind} 特征，请上传纯文本 CSV 文件`;
  }
  return null;
}

export function validateJsonFileMeta(
  file: { name: string; type: string; size: number },
  maxBytes: number,
): string | null {
  if (!file.name.trim().toLowerCase().endsWith(".json")) {
    return "仅支持扩展名为 .json 的备份文件";
  }
  const mime = normalizeMimeType(file.type);
  if (mime && !JSON_ALLOWED_MIME_TYPES.has(mime)) {
    return `不支持的文件 MIME 类型（${mime}），请选择有效的 JSON 备份文件`;
  }
  if (file.size === 0) {
    return "所选 JSON 文件为空";
  }
  if (file.size > maxBytes) {
    return `JSON 文件超过 ${formatSizeLabel(maxBytes)}，请改用 SQLite 快照恢复`;
  }
  return null;
}

export function validateJsonHeaderBytes(bytes: Uint8Array): string | null {
  const kind = detectBinaryOrBomKind(bytes, { strictMz: true });
  if (kind) {
    return `文件校验失败：检测到 ${kind} 特征，请选择有效的 JSON 备份文件`;
  }
  return null;
}
