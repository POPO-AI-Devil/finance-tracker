import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";
import type { ValidationResult } from "@/lib/validation";

export type IpClassification = "hard_blocked" | "private" | "public";

export interface ResolvedIpAddress {
  address: string;
  family: 4 | 6;
}

export type LookupAllFn = (
  hostname: string,
  options: { all: true },
) => Promise<ResolvedIpAddress[]>;

export interface ResolvedHttpTarget {
  url: string;
  bareHost: string;
  isIpLiteral: boolean;
  addresses: ResolvedIpAddress[];
}

export interface ResolvedSmtpTarget {
  bareHost: string;
  isIpLiteral: boolean;
  addresses: ResolvedIpAddress[];
  allLoopback: boolean;
}

export class NotifyNetworkGuardError extends Error {
  readonly reasonCode: string;

  constructor(message: string, reasonCode = "ERR_NETWORK_GUARD") {
    super(message);
    this.name = "NotifyNetworkGuardError";
    this.reasonCode = reasonCode;
  }
}

const HARD_BLOCKED_HOSTNAMES = [
  "metadata.google.internal",
  "metadata.goog",
] as const;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUS_CODES = new Set([204, 205, 304]);

// AWS IMDSv2 IPv6 endpoint inside ULA (fd00:ec2::254)
const AWS_IMDS_V6_BIGINT = 0xfd000ec2000000000000000000000254n;

export const defaultLookupAll: LookupAllFn = async (hostname, options) => {
  const entries = await dns.promises.lookup(hostname, options);
  return entries.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
};

export function parseEnvBoolean(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "true" || trimmed === "1" || trimmed === "yes" || trimmed === "on") {
    return true;
  }
  if (trimmed === "false" || trimmed === "0" || trimmed === "no" || trimmed === "off") {
    return false;
  }
  return undefined;
}

export function isPrivateNetworkAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.NOTIFY_ALLOW_PRIVATE_NETWORKS?.trim();
  if (raw) {
    return parseEnvBoolean(raw) === true;
  }
  // When ALLOWED_ORIGINS is configured, assume reverse-proxied public exposure.
  return !(env.ALLOWED_ORIGINS && env.ALLOWED_ORIGINS.trim().length > 0);
}

export function isNtfyHttpAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return parseEnvBoolean(env.NOTIFY_NTFY_ALLOW_HTTP) === true;
}

export function isSmtpInsecureAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return parseEnvBoolean(env.NOTIFY_SMTP_ALLOW_INSECURE) === true;
}

function stripOptionalBrackets(host: string): string {
  if (host.startsWith("[") && host.endsWith("]")) {
    return host.slice(1, -1);
  }
  return host;
}

function normalizeHostKey(raw: string): string {
  const unbracketed = stripOptionalBrackets(raw.trim());
  const noTrailingDot = unbracketed.endsWith(".") ? unbracketed.slice(0, -1) : unbracketed;
  return noTrailingDot.toLowerCase();
}

export function ipv4ToInt(ip: string): number | null {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip)) {
    return null;
  }
  const parts = ip.split(".").map(Number);
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

export function parseIpv6ToBigInt(rawIp: string): bigint | null {
  if (!rawIp || rawIp.includes("%") || !net.isIPv6(rawIp)) {
    return null;
  }

  let input = rawIp.toLowerCase();
  const lastColon = input.lastIndexOf(":");
  if (lastColon !== -1 && input.slice(lastColon + 1).includes(".")) {
    const v4Part = input.slice(lastColon + 1);
    const v4Int = ipv4ToInt(v4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    input = `${input.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = input.split("::");
  if (doubleColonParts.length > 2) return null;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(":") : [];
  const right = doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(":") : [];

  let groups: string[];
  if (doubleColonParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  if (groups.length !== 8) return null;
  let result = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    result = (result << 16n) | BigInt(Number.parseInt(g, 16));
  }
  return result;
}

function inIpv4Cidr(ipInt: number, baseStr: string, prefix: number): boolean {
  const baseInt = ipv4ToInt(baseStr);
  if (baseInt === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function classifyIpv4Int(ipInt: number): IpClassification {
  // Hard-blocked: unspecified, cloud metadata, link-local, multicast, reserved
  if (
    inIpv4Cidr(ipInt, "0.0.0.0", 8) ||
    inIpv4Cidr(ipInt, "100.100.100.200", 32) ||
    inIpv4Cidr(ipInt, "169.254.0.0", 16) ||
    inIpv4Cidr(ipInt, "192.0.0.0", 24) ||
    inIpv4Cidr(ipInt, "192.0.2.0", 24) ||
    inIpv4Cidr(ipInt, "192.88.99.0", 24) ||
    inIpv4Cidr(ipInt, "198.18.0.0", 15) ||
    inIpv4Cidr(ipInt, "198.51.100.0", 24) ||
    inIpv4Cidr(ipInt, "203.0.113.0", 24) ||
    inIpv4Cidr(ipInt, "224.0.0.0", 4) ||
    inIpv4Cidr(ipInt, "240.0.0.0", 4)
  ) {
    return "hard_blocked";
  }

  // Private / loopback / shared address space (CGNAT except 100.100.100.200)
  if (
    inIpv4Cidr(ipInt, "10.0.0.0", 8) ||
    inIpv4Cidr(ipInt, "100.64.0.0", 10) ||
    inIpv4Cidr(ipInt, "127.0.0.0", 8) ||
    inIpv4Cidr(ipInt, "172.16.0.0", 12) ||
    inIpv4Cidr(ipInt, "192.168.0.0", 16)
  ) {
    return "private";
  }

  return "public";
}

export function classifyIpv6BigInt(v6: bigint): IpClassification {
  if (v6 === 0n) return "hard_blocked"; // ::/128 unspecified
  if (v6 === 1n) return "private"; // ::1/128 loopback

  // Deprecated IPv4-compatible IPv6 ::/96 (excluding :: and ::1)
  if ((v6 >> 32n) === 0n) {
    return "hard_blocked";
  }

  // IPv4-mapped IPv6 ::ffff:0:0/96
  if ((v6 >> 32n) === 0xffffn) {
    return classifyIpv4Int(Number(v6 & 0xffffffffn));
  }

  // Well-known NAT64 prefix 64:ff9b::/96
  if ((v6 >> 32n) === 0x0064ff9bn) {
    return classifyIpv4Int(Number(v6 & 0xffffffffn));
  }

  // Link-local fe80::/10
  if ((v6 >> 118n) === 0x3fan) {
    return "hard_blocked";
  }

  // Deprecated site-local fec0::/10
  if ((v6 >> 118n) === 0x3fbn) {
    return "hard_blocked";
  }

  // Multicast ff00::/8
  if ((v6 >> 120n) === 0xffn) {
    return "hard_blocked";
  }

  // AWS IMDSv2 IPv6 metadata address
  if (v6 === AWS_IMDS_V6_BIGINT) {
    return "hard_blocked";
  }

  // Unique local addresses fc00::/7
  if ((v6 >> 121n) === 0x7en) {
    return "private";
  }

  // Discard-only 100::/64
  if ((v6 >> 64n) === 0x0100000000000000n) {
    return "hard_blocked";
  }

  // Documentation 2001:db8::/32 and benchmarking 2001:2::/48
  if ((v6 >> 96n) === 0x20010db8n || (v6 >> 80n) === 0x200100020000n) {
    return "hard_blocked";
  }

  // 6to4 2002::/16 embeds IPv4 in bits 16..48 from MSB
  if ((v6 >> 112n) === 0x2002n) {
    return classifyIpv4Int(Number((v6 >> 80n) & 0xffffffffn));
  }

  // Global unicast 2000::/3
  if ((v6 >> 125n) === 1n) {
    return "public";
  }

  // Any other reserved IPv6 space
  return "hard_blocked";
}

export function classifyIpAddress(rawIp: string): IpClassification | null {
  const bare = stripOptionalBrackets(rawIp.trim());
  if (!bare || bare.includes("%")) return null;
  const v4 = ipv4ToInt(bare);
  if (v4 !== null) {
    return classifyIpv4Int(v4);
  }
  const v6 = parseIpv6ToBigInt(bare);
  if (v6 !== null) {
    return classifyIpv6BigInt(v6);
  }
  return null;
}

export function isLoopbackIp(rawIp: string): boolean {
  const bare = stripOptionalBrackets(rawIp.trim());
  const v4 = ipv4ToInt(bare);
  if (v4 !== null) {
    return inIpv4Cidr(v4, "127.0.0.0", 8);
  }
  const v6 = parseIpv6ToBigInt(bare);
  if (v6 !== null) {
    if (v6 === 1n) return true;
    if ((v6 >> 32n) === 0xffffn) {
      return inIpv4Cidr(Number(v6 & 0xffffffffn), "127.0.0.0", 8);
    }
  }
  return false;
}

export function isLoopbackHostname(rawHost: string): boolean {
  const normalized = normalizeHostKey(rawHost);
  if (!normalized) return false;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "ip6-localhost" ||
    normalized === "ip6-loopback"
  ) {
    return true;
  }
  return isLoopbackIp(normalized);
}

export function isNonStandardIpNotation(rawHost: string): boolean {
  const trimmed = rawHost.trim();
  if (!trimmed) return true;

  if (trimmed.startsWith("[") || trimmed.endsWith("]")) {
    if (!(trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      return true;
    }
    const inner = trimmed.slice(1, -1);
    return parseIpv6ToBigInt(inner) === null;
  }

  if (trimmed.includes(":")) {
    return parseIpv6ToBigInt(trimmed) === null;
  }

  const withoutTrailingDot = trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  if (!withoutTrailingDot || withoutTrailingDot.includes("..")) {
    return true;
  }

  const labels = withoutTrailingDot.split(".");
  const allNumericOrHex = labels.every(
    (label) => label.length > 0 && /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+)$/.test(label),
  );

  if (allNumericOrHex) {
    // Only canonical dotted-quad IPv4 without leading zeros or trailing dot is valid.
    return trimmed.endsWith(".") || labels.length !== 4 || ipv4ToInt(trimmed) === null;
  }

  // Also reject non-IP hostnames ending in an all-numeric/hex TLD (e.g. foo.0x7f or foo.123).
  const lastLabel = labels[labels.length - 1];
  if (labels.length >= 2 && /^(?:0[xX][0-9a-fA-F]+|\d+)$/.test(lastLabel)) {
    return true;
  }

  return false;
}

export function isHardBlockedHostname(rawHost: string): boolean {
  const normalized = normalizeHostKey(rawHost);
  if (!normalized) return true;
  return HARD_BLOCKED_HOSTNAMES.some(
    (blocked) => normalized === blocked || normalized.endsWith(`.${blocked}`),
  );
}

export interface AllowedNotifyHosts {
  hostnames: Set<string>;
  ipv4s: Set<number>;
  ipv6s: Set<bigint>;
}

export function parseAllowedNotifyHosts(
  env: Record<string, string | undefined> = process.env,
): AllowedNotifyHosts {
  const hostnames = new Set<string>();
  const ipv4s = new Set<number>();
  const ipv6s = new Set<bigint>();

  const raw = env.NOTIFY_ALLOWED_HOSTS;
  if (!raw) {
    return { hostnames, ipv4s, ipv6s };
  }

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || isNonStandardIpNotation(trimmed)) {
      continue;
    }
    const bare = stripOptionalBrackets(trimmed);
    const v4 = ipv4ToInt(bare);
    if (v4 !== null) {
      ipv4s.add(v4);
      continue;
    }
    const v6 = parseIpv6ToBigInt(bare);
    if (v6 !== null) {
      ipv6s.add(v6);
      continue;
    }
    const key = normalizeHostKey(bare);
    if (key) {
      hostnames.add(key);
    }
  }

  return { hostnames, ipv4s, ipv6s };
}

export function isTargetAllowlisted(
  rawHostOrIp: string,
  allowlist: AllowedNotifyHosts,
): boolean {
  const bare = stripOptionalBrackets(rawHostOrIp.trim());
  const v4 = ipv4ToInt(bare);
  if (v4 !== null) {
    return allowlist.ipv4s.has(v4);
  }
  const v6 = parseIpv6ToBigInt(bare);
  if (v6 !== null) {
    if (allowlist.ipv6s.has(v6)) return true;
    if ((v6 >> 32n) === 0xffffn) {
      return allowlist.ipv4s.has(Number(v6 & 0xffffffffn));
    }
    return false;
  }
  const key = normalizeHostKey(bare);
  return allowlist.hostnames.has(key);
}

function validateIpPolicy(
  ip: string,
  options: {
    allowPrivate: boolean;
    hostAllowlisted: boolean;
    allowlist: AllowedNotifyHosts;
    protocol?: "http:" | "https:";
    allowHttp?: boolean;
  },
): ValidationResult<IpClassification> {
  const classification = classifyIpAddress(ip);
  if (!classification) {
    return { ok: false, error: "目标地址格式无效" };
  }
  if (classification === "hard_blocked") {
    return { ok: false, error: "禁止访问云元数据、链路本地、未指定或保留网络地址" };
  }
  const ipAllowlisted = isTargetAllowlisted(ip, options.allowlist);
  if (classification === "private") {
    if (!options.allowPrivate && !options.hostAllowlisted && !ipAllowlisted) {
      return { ok: false, error: "当前策略禁止访问私网或环回地址" };
    }
  }
  if (
    options.protocol === "http:" &&
    classification === "public" &&
    !options.allowHttp &&
    !options.hostAllowlisted &&
    !ipAllowlisted
  ) {
    return { ok: false, error: "公网 ntfy 服务器必须使用 https://（或设置 NOTIFY_NTFY_ALLOW_HTTP=true）" };
  }
  return { ok: true, data: classification };
}

function extractRawHostFromHttpUrl(trimmed: string): ValidationResult<string> {
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#\\]*)/.exec(trimmed);
  if (!schemeMatch) {
    return { ok: false, error: "ntfy 服务器地址格式无效，须为 http:// 或 https:// URL" };
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    return { ok: false, error: "ntfy 服务器地址仅支持 http 或 https 协议" };
  }
  const authority = schemeMatch[2];
  if (!authority) {
    return { ok: false, error: "ntfy 服务器地址缺少主机名" };
  }
  if (authority.includes("@")) {
    return { ok: false, error: "ntfy 服务器地址不应包含账号信息、查询参数或锚点" };
  }
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    if (closeIdx === -1) {
      return { ok: false, error: "ntfy 服务器地址 IPv6 格式无效" };
    }
    const rest = authority.slice(closeIdx + 1);
    if (rest && !/^:\d+$/.test(rest)) {
      return { ok: false, error: "ntfy 服务器地址端口格式无效" };
    }
    return { ok: true, data: authority.slice(0, closeIdx + 1) };
  }
  const colonIdx = authority.indexOf(":");
  if (colonIdx !== -1) {
    const portPart = authority.slice(colonIdx + 1);
    if (!/^\d+$/.test(portPart)) {
      return { ok: false, error: "ntfy 服务器地址端口格式无效" };
    }
    return { ok: true, data: authority.slice(0, colonIdx) };
  }
  return { ok: true, data: authority };
}

export function parseNtfyServerUrlSyntax(
  raw: string,
  defaultServerUrl: string,
): ValidationResult<{ url: string; rawHost: string; bareHost: string; protocol: "http:" | "https:" }> {
  const trimmed = raw.trim();
  if (!trimmed) {
    const parsedDefault = new URL(defaultServerUrl);
    return {
      ok: true,
      data: {
        url: defaultServerUrl,
        rawHost: parsedDefault.hostname,
        bareHost: stripOptionalBrackets(parsedDefault.hostname),
        protocol: parsedDefault.protocol as "http:" | "https:",
      },
    };
  }
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: "ntfy 服务器地址不能包含空白或控制字符" };
  }

  const rawHostRes = extractRawHostFromHttpUrl(trimmed);
  if (!rawHostRes.ok) return rawHostRes;

  if (rawHostRes.data.includes("%")) {
    return { ok: false, error: "ntfy 服务器主机名不能包含百分号编码" };
  }

  if (isNonStandardIpNotation(rawHostRes.data)) {
    return { ok: false, error: "禁止使用非标准整数、八进制或十六进制 IP 地址" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "ntfy 服务器地址格式无效，须为 http(s) URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "ntfy 服务器地址仅支持 http 或 https 协议" };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, error: "ntfy 服务器地址不应包含账号信息、查询参数或锚点" };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    data: {
      url: `${parsed.origin}${cleanPath}`,
      rawHost: rawHostRes.data,
      bareHost: stripOptionalBrackets(parsed.hostname),
      protocol: parsed.protocol,
    },
  };
}

function validateHostStaticPolicy(
  bareHost: string,
  options: {
    protocol?: "http:" | "https:";
    env?: Record<string, string | undefined>;
  } = {},
): ValidationResult<true> {
  const env = options.env ?? process.env;
  if (isHardBlockedHostname(bareHost)) {
    return { ok: false, error: "禁止访问云元数据主机地址" };
  }

  const allowPrivate = isPrivateNetworkAllowed(env);
  const allowHttp = isNtfyHttpAllowed(env);
  const allowlist = parseAllowedNotifyHosts(env);
  const hostAllowlisted = isTargetAllowlisted(bareHost, allowlist);

  if (net.isIP(bareHost) !== 0) {
    const ipCheck = validateIpPolicy(bareHost, {
      allowPrivate,
      hostAllowlisted,
      allowlist,
      protocol: options.protocol,
      allowHttp,
    });
    if (!ipCheck.ok) return ipCheck;
    return { ok: true, data: true };
  }

  if (isLoopbackHostname(bareHost) && !allowPrivate && !hostAllowlisted) {
    return { ok: false, error: "当前策略禁止访问环回或本机地址" };
  }

  if (
    options.protocol === "http:" &&
    !allowPrivate &&
    !allowHttp &&
    !hostAllowlisted
  ) {
    return { ok: false, error: "公网 ntfy 服务器必须使用 https://（或设置 NOTIFY_NTFY_ALLOW_HTTP=true）" };
  }

  return { ok: true, data: true };
}

export function validateNtfyServerUrlPolicy(
  raw: string,
  defaultServerUrl: string,
  env: Record<string, string | undefined> = process.env,
): ValidationResult<string> {
  const syntax = parseNtfyServerUrlSyntax(raw, defaultServerUrl);
  if (!syntax.ok) return syntax;

  const policy = validateHostStaticPolicy(syntax.data.bareHost, {
    protocol: syntax.data.protocol,
    env,
  });
  if (!policy.ok) return policy;

  return { ok: true, data: syntax.data.url };
}

export function validateSmtpHostPolicy(
  rawHost: string,
  env: Record<string, string | undefined> = process.env,
): ValidationResult<string> {
  if (/[\r\n\0]/.test(rawHost)) {
    return { ok: false, error: "SMTP 主机不能包含换行或空字符" };
  }
  const trimmed = rawHost.trim();
  if (!trimmed) {
    return { ok: true, data: "" };
  }
  if (trimmed.length > 255) {
    return { ok: false, error: "SMTP 主机长度不能超过 255 个字符" };
  }
  if (/[\s/\\?#@,%]/.test(trimmed)) {
    return { ok: false, error: "SMTP 主机格式无效" };
  }
  if (trimmed.includes(":") && !/^\[.*\]$/.test(trimmed) && !net.isIPv6(trimmed)) {
    return { ok: false, error: "SMTP 主机格式无效（端口号请在端口栏填写）" };
  }
  if (isNonStandardIpNotation(trimmed)) {
    return { ok: false, error: "禁止使用非标准整数、八进制或十六进制 IP 地址" };
  }

  const bareHost = stripOptionalBrackets(trimmed);
  const policy = validateHostStaticPolicy(bareHost, { env });
  if (!policy.ok) return policy;

  return { ok: true, data: bareHost };
}

async function resolveAndValidateHostAddresses(
  bareHost: string,
  options: {
    protocol?: "http:" | "https:";
    enforceHttpPolicy?: boolean;
    lookup?: LookupAllFn;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<{ isIpLiteral: boolean; addresses: ResolvedIpAddress[] }> {
  const env = options.env ?? process.env;
  const allowPrivate = isPrivateNetworkAllowed(env);
  const allowHttp = options.enforceHttpPolicy ? isNtfyHttpAllowed(env) : true;
  const allowlist = parseAllowedNotifyHosts(env);
  const hostAllowlisted = isTargetAllowlisted(bareHost, allowlist);

  const policy = validateHostStaticPolicy(bareHost, {
    protocol: options.enforceHttpPolicy ? options.protocol : undefined,
    env,
  });
  if (!policy.ok) {
    throw new NotifyNetworkGuardError(policy.error);
  }

  const ipFamily = net.isIP(bareHost);
  if (ipFamily === 4 || ipFamily === 6) {
    const check = validateIpPolicy(bareHost, {
      allowPrivate,
      hostAllowlisted,
      allowlist,
      protocol: options.enforceHttpPolicy ? options.protocol : undefined,
      allowHttp,
    });
    if (!check.ok) {
      throw new NotifyNetworkGuardError(check.error);
    }
    return {
      isIpLiteral: true,
      addresses: [{ address: bareHost, family: ipFamily }],
    };
  }

  const lookupFn = options.lookup ?? defaultLookupAll;
  const cleanLookupHost = bareHost.endsWith(".") ? bareHost.slice(0, -1) : bareHost;
  const resolved = await lookupFn(cleanLookupHost, { all: true });
  if (!resolved || resolved.length === 0) {
    const err = new Error("DNS resolution returned no addresses") as NodeJS.ErrnoException;
    err.code = "ENOTFOUND";
    throw err;
  }

  const validated: ResolvedIpAddress[] = [];
  for (const item of resolved) {
    const check = validateIpPolicy(item.address, {
      allowPrivate,
      hostAllowlisted,
      allowlist,
      protocol: options.enforceHttpPolicy ? options.protocol : undefined,
      allowHttp,
    });
    if (!check.ok) {
      throw new NotifyNetworkGuardError(check.error);
    }
    validated.push({
      address: item.address,
      family: net.isIPv6(item.address) ? 6 : 4,
    });
  }

  return {
    isIpLiteral: false,
    addresses: validated,
  };
}

export async function resolveAndValidateHttpTarget(
  rawUrl: string,
  options: {
    enforceNtfyHttpPolicy?: boolean;
    lookup?: LookupAllFn;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<ResolvedHttpTarget> {
  const syntax = parseNtfyServerUrlSyntax(rawUrl, rawUrl);
  if (!syntax.ok || !rawUrl.trim()) {
    throw new NotifyNetworkGuardError(syntax.ok ? "目标 URL 不能为空" : syntax.error);
  }
  const resolved = await resolveAndValidateHostAddresses(syntax.data.bareHost, {
    protocol: syntax.data.protocol,
    enforceHttpPolicy: options.enforceNtfyHttpPolicy ?? true,
    lookup: options.lookup,
    env: options.env,
  });

  return {
    url: rawUrl.trim(),
    bareHost: syntax.data.bareHost,
    isIpLiteral: resolved.isIpLiteral,
    addresses: resolved.addresses,
  };
}

export async function resolveAndValidateSmtpTarget(
  rawHost: string,
  options: {
    lookup?: LookupAllFn;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<ResolvedSmtpTarget> {
  const hostCheck = validateSmtpHostPolicy(rawHost, options.env);
  if (!hostCheck.ok || !hostCheck.data) {
    throw new NotifyNetworkGuardError(hostCheck.ok ? "SMTP 主机不能为空" : hostCheck.error);
  }

  const resolved = await resolveAndValidateHostAddresses(hostCheck.data, {
    lookup: options.lookup,
    env: options.env,
  });

  const allLoopback =
    resolved.addresses.length > 0 &&
    resolved.addresses.every((addr) => isLoopbackIp(addr.address));

  return {
    bareHost: hostCheck.data,
    isIpLiteral: resolved.isIpLiteral,
    addresses: resolved.addresses,
    allLoopback,
  };
}

type NodeLookupFn = (
  hostname: string,
  options: { all?: boolean; family?: number },
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | Array<{ address: string; family: number }>,
    family?: number,
  ) => void,
) => void;

export function createPinnedLookup(addresses: ResolvedIpAddress[]): NodeLookupFn {
  if (addresses.length === 0) {
    throw new NotifyNetworkGuardError("缺少已校验的目标 IP 地址");
  }
  return (_hostname, opts, callback) => {
    if (opts && opts.all) {
      callback(
        null,
        addresses.map((a) => ({ address: a.address, family: a.family })),
      );
      return;
    }
    const requestedFamily = opts?.family;
    const matched =
      requestedFamily === 4 || requestedFamily === 6
        ? (addresses.find((a) => a.family === requestedFamily) ?? addresses[0])
        : addresses[0];
    callback(null, matched.address, matched.family);
  };
}

export async function pinnedFetch(
  url: string,
  init: RequestInit,
  addresses: ResolvedIpAddress[],
): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new NotifyNetworkGuardError("不支持的请求协议");
  }

  const isHttps = parsed.protocol === "https:";
  const bareHostname = stripOptionalBrackets(parsed.hostname);
  const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
  const headersObj: Record<string, string> = {};
  const incomingHeaders = new Headers(init.headers);
  incomingHeaders.forEach((value, key) => {
    headersObj[key] = value;
  });
  if (!Object.keys(headersObj).some((k) => k.toLowerCase() === "host")) {
    headersObj.Host = parsed.host;
  }

  let bodyBuffer: Buffer | undefined;
  if (typeof init.body === "string") {
    bodyBuffer = Buffer.from(init.body, "utf8");
  } else if (init.body instanceof Uint8Array) {
    bodyBuffer = Buffer.from(init.body);
  }
  if (
    bodyBuffer !== undefined &&
    !Object.keys(headersObj).some((k) => k.toLowerCase() === "content-length")
  ) {
    headersObj["Content-Length"] = String(bodyBuffer.byteLength);
  }

  const signal = init.signal ?? undefined;
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("Aborted", "AbortError");
  }

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let activeResponse: http.IncomingMessage | null = null;
    const transport = isHttps ? https : http;
    const requestOptions: https.RequestOptions & { autoSelectFamily?: boolean } = {
      hostname: bareHostname,
      port,
      path: `${parsed.pathname}${parsed.search}`,
      method: init.method ?? "GET",
      headers: headersObj,
      agent: false,
      autoSelectFamily: true,
      lookup: createPinnedLookup(addresses) as unknown as https.RequestOptions["lookup"],
      ...(isHttps && net.isIP(bareHostname) === 0 ? { servername: bareHostname } : {}),
    };

    const cleanupSignal = () => {
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (err: unknown) => {
      cleanupSignal();
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = transport.request(requestOptions, (res) => {
      activeResponse = res;
      if (signal?.aborted) {
        const reason =
          signal.reason instanceof Error
            ? signal.reason
            : new DOMException("Aborted", "AbortError");
        req.destroy(reason);
        res.destroy(reason);
        fail(reason);
        return;
      }

      const status = res.statusCode ?? 0;
      if (
        REDIRECT_STATUS_CODES.has(status) ||
        (status >= 300 && status < 400 && Boolean(res.headers.location))
      ) {
        res.destroy();
        const redirectErr = new TypeError("已拒绝重定向响应") as TypeError & { code?: string };
        redirectErr.code = "ERR_REDIRECT_BLOCKED";
        fail(redirectErr);
        return;
      }

      const headers = new Headers();
      for (const [key, val] of Object.entries(res.headers)) {
        if (Array.isArray(val)) {
          for (const item of val) headers.append(key, item);
        } else if (val !== undefined) {
          headers.set(key, val);
        }
      }

      if (NULL_BODY_STATUS_CODES.has(status)) {
        cleanupSignal();
        res.resume();
        if (!settled) {
          settled = true;
          resolve(
            new Response(null, {
              status,
              statusText: res.statusMessage,
              headers,
            }),
          );
        }
        return;
      }

      // Keep abort listener active until response body stream finishes, closes, errors, or cancels.
      res.once("end", cleanupSignal);
      res.once("close", cleanupSignal);
      res.on("error", () => {
        cleanupSignal();
        // Stream consumer handles error / cancellation without crashing process.
      });
      const webStream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
      if (!settled) {
        settled = true;
        resolve(
          new Response(webStream, {
            status,
            statusText: res.statusMessage,
            headers,
          }),
        );
      }
    });

    const onAbort = () => {
      const reason =
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("Aborted", "AbortError");
      cleanupSignal();
      req.destroy(reason);
      if (activeResponse && !activeResponse.destroyed) {
        activeResponse.destroy(reason);
      }
      fail(reason);
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    req.on("error", fail);
    if (bodyBuffer !== undefined) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

export function createPinnedSmtpGetSocket(
  addresses: ResolvedIpAddress[],
  bareHost: string,
) {
  const pinnedLookup = createPinnedLookup(addresses);
  return (
    options: { port?: string | number; connectionTimeout?: number },
    callback: (err: Error | null, socketOptions: { connection: net.Socket } | false) => void,
  ) => {
    let settled = false;
    const port = Number(options.port) || 587;
    const timeoutMs = Number(options.connectionTimeout) || 10_000;

    const socket = net.connect({
      host: bareHost,
      port,
      autoSelectFamily: true,
      lookup: pinnedLookup as unknown as net.LookupFunction,
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      const err = new Error("SMTP connection timed out") as NodeJS.ErrnoException;
      err.code = "ETIMEDOUT";
      callback(err, false);
    }, timeoutMs);
    timer.unref?.();

    const onConnect = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener("error", onError);
      callback(null, { connection: socket });
    };

    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener("connect", onConnect);
      socket.destroy();
      callback(err, false);
    };

    socket.once("connect", onConnect);
    socket.once("error", onError);
  };
}
