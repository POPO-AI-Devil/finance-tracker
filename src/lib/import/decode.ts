import iconv from "iconv-lite";

export type CsvEncodingOption = "auto" | "utf-8" | "gbk";
export type DetectedCsvEncoding = "utf-8" | "utf-8-bom" | "gbk";

export interface DecodedCsvResult {
  text: string;
  detectedEncoding: DetectedCsvEncoding;
}

const BASE64_DATA_URL_PREFIX_RE = /^data:[^;,]+(?:;[^;,]+)*;base64,/i;
const INVALID_BASE64_BODY_CHAR_RE = /[^A-Za-z0-9+/]/;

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

export function decodeBase64Csv(rawBase64: string): Buffer {
  const stripped = rawBase64.trim().replace(BASE64_DATA_URL_PREFIX_RE, "").replace(/\s+/g, "");
  if (!stripped || stripped.length % 4 !== 0) {
    throw new Error("CSV 文件 Base64 编码格式无效");
  }

  let padLen = 0;
  if (stripped.endsWith("==")) {
    padLen = 2;
  } else if (stripped.endsWith("=")) {
    padLen = 1;
  }

  const body = padLen > 0 ? stripped.slice(0, stripped.length - padLen) : stripped;
  if (!body || INVALID_BASE64_BODY_CHAR_RE.test(body)) {
    throw new Error("CSV 文件 Base64 编码格式无效");
  }

  return Buffer.from(stripped, "base64");
}

/**
 * Decodes raw CSV bytes supporting UTF-8 (with or without BOM) and GBK via iconv-lite.
 */
export function decodeCsvBuffer(
  buffer: Buffer,
  encoding: CsvEncodingOption = "auto",
): DecodedCsvResult {
  if (buffer.length === 0) {
    throw new Error("CSV 文件为空");
  }

  const bom = hasUtf8Bom(buffer);

  if (encoding === "utf-8") {
    const slice = bom ? buffer.subarray(3) : buffer;
    const text = tryDecodeStrictUtf8(slice);
    if (text === null) {
      throw new Error("文件不是有效的 UTF-8 编码，请尝试切换为 GBK");
    }
    return {
      text: text.replace(/^\uFEFF/, ""),
      detectedEncoding: bom ? "utf-8-bom" : "utf-8",
    };
  }

  if (encoding === "gbk") {
    return {
      text: iconv.decode(buffer, "gbk"),
      detectedEncoding: "gbk",
    };
  }

  if (bom) {
    const slice = buffer.subarray(3);
    const utf8Text = tryDecodeStrictUtf8(slice);
    if (utf8Text !== null) {
      return {
        text: utf8Text.replace(/^\uFEFF/, ""),
        detectedEncoding: "utf-8-bom",
      };
    }
  }

  const utf8Text = tryDecodeStrictUtf8(buffer);
  if (utf8Text !== null) {
    return {
      text: utf8Text.replace(/^\uFEFF/, ""),
      detectedEncoding: utf8Text.startsWith("\uFEFF") ? "utf-8-bom" : "utf-8",
    };
  }

  return {
    text: iconv.decode(buffer, "gbk"),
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
      throw new Error("CSV 内容为空");
    }
    if (encoding === "gbk") {
      throw new Error("纯文本输入仅支持 UTF-8，若需解析 GBK 文件请上传原始文件");
    }
    const hadBom = params.csvText.startsWith("\uFEFF");
    return {
      text: hadBom ? params.csvText.slice(1) : params.csvText,
      detectedEncoding: hadBom ? "utf-8-bom" : "utf-8",
    };
  }
  throw new Error("请提供 CSV 文件内容");
}
