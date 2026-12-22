import iconv from "iconv-lite";
import { CSV_ALLOWED_MIME_TYPES, detectBinaryOrBomKind } from "@/lib/file-validation";

export type CsvEncodingOption = "auto" | "utf-8" | "gbk";
export type DetectedCsvEncoding = "utf-8" | "utf-8-bom" | "gbk";

export interface DecodedCsvResult {
  text: string;
  detectedEncoding: DetectedCsvEncoding;
}

export class CsvInputError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "CsvInputError";
  }
}

const DATA_URL_BASE64_RE = /^data:([^;,]+)((?:;[^;,]+)*);base64,([\s\S]*)$/i;
const INVALID_BASE64_BODY_CHAR_RE = /[^A-Za-z0-9+/]/;
export const MAX_AUTO_CONTROL_CHAR_RATIO = 0.01;
export const MAX_EXPLICIT_CONTROL_CHAR_RATIO = 0.02;

function hasUtf8Bom(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
}

function tryDecodeStrictUtf8(buffer: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

function isDisallowedControlCode(code: number): boolean {
  return (
    code <= 0x08 ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    code === 0x7f ||
    (code >= 0x80 && code <= 0x9f)
  );
}

function assertTextClean(
  text: string,
  options: { maxControlRatio: number; checkReplacement: boolean },
): void {
  if (text.length === 0) return;

  let badCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0) {
      throw new CsvInputError("CSV 内容包含非法 NUL 空字节");
    }
    if (isDisallowedControlCode(code) || (options.checkReplacement && code === 0xfffd)) {
      badCount += 1;
    }
  }

  if (badCount / text.length > options.maxControlRatio) {
    throw new CsvInputError(
      "文件内容包含过多不可打印控制字符或无效字节，疑似二进制文件，已拒绝解析",
    );
  }
}

export function decodeBase64Csv(rawBase64: string): Buffer {
  const trimmed = rawBase64.trim();
  let base64Payload = trimmed;

  if (/^data:/i.test(trimmed)) {
    const match = DATA_URL_BASE64_RE.exec(trimmed);
    if (!match) {
      throw new CsvInputError("CSV Data URL 格式无效，仅支持 Base64 编码的 CSV 或纯文本");
    }
    const mime = match[1].trim().toLowerCase();
    if (!CSV_ALLOWED_MIME_TYPES.has(mime)) {
      throw new CsvInputError(`不支持的 Data URL 文件类型（${mime}），仅允许 CSV 或纯文本`);
    }
    base64Payload = match[3];
  }

  const stripped = base64Payload.replace(/\s+/g, "");
  if (!stripped || stripped.length % 4 !== 0) {
    throw new CsvInputError("CSV 文件 Base64 编码格式无效");
  }

  let padLen = 0;
  if (stripped.endsWith("==")) {
    padLen = 2;
  } else if (stripped.endsWith("=")) {
    padLen = 1;
  }

  const body = padLen > 0 ? stripped.slice(0, stripped.length - padLen) : stripped;
  if (!body || INVALID_BASE64_BODY_CHAR_RE.test(body)) {
    throw new CsvInputError("CSV 文件 Base64 编码格式无效");
  }

  return Buffer.from(stripped, "base64");
}

/**
 * Decodes raw CSV bytes supporting UTF-8 (with or without BOM) and GBK via iconv-lite,
 * while rejecting NUL bytes, UTF-16/32 BOMs, binary file magic headers, and control-heavy payloads.
 */
export function decodeCsvBuffer(
  buffer: Buffer,
  encoding: CsvEncodingOption = "auto",
): DecodedCsvResult {
  if (buffer.length === 0) {
    throw new CsvInputError("CSV 文件为空");
  }

  const binaryKind = detectBinaryOrBomKind(buffer);
  if (binaryKind) {
    throw new CsvInputError(`文件不是有效的纯文本 CSV（检测到 ${binaryKind}），已拒绝解析`);
  }

  const bom = hasUtf8Bom(buffer);

  if (encoding === "utf-8") {
    const slice = bom ? buffer.subarray(3) : buffer;
    const text = tryDecodeStrictUtf8(slice);
    if (text === null) {
      throw new CsvInputError("文件不是有效的 UTF-8 编码，请尝试切换为 GBK");
    }
    assertTextClean(text, {
      maxControlRatio: MAX_EXPLICIT_CONTROL_CHAR_RATIO,
      checkReplacement: false,
    });
    return {
      text: text.replace(/^\uFEFF/, ""),
      detectedEncoding: bom ? "utf-8-bom" : "utf-8",
    };
  }

  if (encoding === "gbk") {
    const text = iconv.decode(buffer, "gbk");
    assertTextClean(text, {
      maxControlRatio: MAX_EXPLICIT_CONTROL_CHAR_RATIO,
      checkReplacement: false,
    });
    return {
      text,
      detectedEncoding: "gbk",
    };
  }

  if (bom) {
    const slice = buffer.subarray(3);
    const utf8Text = tryDecodeStrictUtf8(slice);
    if (utf8Text === null) {
      throw new CsvInputError("文件包含 UTF-8 BOM 但内容不是有效的 UTF-8 编码");
    }
    assertTextClean(utf8Text, {
      maxControlRatio: MAX_AUTO_CONTROL_CHAR_RATIO,
      checkReplacement: false,
    });
    return {
      text: utf8Text.replace(/^\uFEFF/, ""),
      detectedEncoding: "utf-8-bom",
    };
  }

  const utf8Text = tryDecodeStrictUtf8(buffer);
  if (utf8Text !== null) {
    assertTextClean(utf8Text, {
      maxControlRatio: MAX_AUTO_CONTROL_CHAR_RATIO,
      checkReplacement: false,
    });
    return {
      text: utf8Text.replace(/^\uFEFF/, ""),
      detectedEncoding: utf8Text.startsWith("\uFEFF") ? "utf-8-bom" : "utf-8",
    };
  }

  const gbkText = iconv.decode(buffer, "gbk");
  assertTextClean(gbkText, {
    maxControlRatio: MAX_AUTO_CONTROL_CHAR_RATIO,
    checkReplacement: true,
  });
  return {
    text: gbkText,
    detectedEncoding: "gbk",
  };
}

export function decodeCsvInput(params: {
  csvBase64?: string;
  csvText?: string;
  encoding?: CsvEncodingOption;
}): DecodedCsvResult {
  const encoding = params.encoding ?? "auto";
  if (typeof params.csvBase64 === "string" && params.csvBase64.trim().length > 0) {
    const buffer = decodeBase64Csv(params.csvBase64);
    return decodeCsvBuffer(buffer, encoding);
  }
  if (typeof params.csvText === "string") {
    if (!params.csvText.trim()) {
      throw new CsvInputError("CSV 内容为空");
    }
    if (params.csvText.includes("\0")) {
      throw new CsvInputError("CSV 内容包含非法 NUL 空字节");
    }
    if (encoding === "gbk") {
      throw new CsvInputError("纯文本输入仅支持 UTF-8，若需解析 GBK 文件请上传原始文件");
    }
    assertTextClean(params.csvText, {
      maxControlRatio: MAX_AUTO_CONTROL_CHAR_RATIO,
      checkReplacement: false,
    });
    const hadBom = params.csvText.startsWith("\uFEFF");
    return {
      text: hadBom ? params.csvText.slice(1) : params.csvText,
      detectedEncoding: hadBom ? "utf-8-bom" : "utf-8",
    };
  }
  throw new CsvInputError("请提供 CSV 文件内容");
}
