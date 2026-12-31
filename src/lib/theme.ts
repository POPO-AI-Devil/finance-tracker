export const THEMES = ["aurora", "titanium"] as const;

export type ThemeId = (typeof THEMES)[number];

export const DEFAULT_THEME: ThemeId = "aurora";

export const THEME_COOKIE_NAME = "ft_theme";
export const THEME_STORAGE_KEY = "ft_theme";
export const THEME_COOKIE_MAX_AGE = 31536000; // 1 year

export interface ThemeOption {
  id: ThemeId;
  name: string;
  englishName: string;
  tagline: string;
  description: string;
  meshPreview: string;
  swatchGradient: string;
  accentGradient: string;
  accentColor: string;
  accentSoft: string;
  chartPrimary: string;
  chartSecondary: string;
  chartBarSoft: string;
  chartStackMuted: string;
  chartAxisTick: string;
  chartCursor: string;
  chartSubPrimary: string;
  chartSubPeak: string;
  isDefault?: boolean;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: "aurora",
    name: "晨曦冰雾",
    englishName: "Aurora Frost",
    tagline: "冰蓝 × 薰衣草 × 薄荷极光",
    description: "冰蓝与淡薰衣草极光渐变底色，搭配通透白磨砂玻璃与深钴靛蓝主色",
    meshPreview:
      "radial-gradient(circle at 14% 16%, rgba(167,208,255,0.82) 0%, transparent 52%), radial-gradient(circle at 86% 12%, rgba(216,195,255,0.78) 0%, transparent 50%), radial-gradient(circle at 72% 88%, rgba(182,240,224,0.72) 0%, transparent 54%), linear-gradient(135deg, #f3f6fc 0%, #eef2f9 100%)",
    swatchGradient: "linear-gradient(135deg, #60a5fa 0%, #6366f1 55%, #5eead4 100%)",
    accentGradient: "linear-gradient(135deg, #2563eb 0%, #5b50e6 100%)",
    accentColor: "#2563eb",
    accentSoft: "rgba(37, 99, 235, 0.12)",
    chartPrimary: "#2563eb",
    chartSecondary: "#5b50e6",
    chartBarSoft: "rgba(59, 130, 246, 0.22)",
    chartStackMuted: "rgba(71, 85, 105, 0.34)",
    chartAxisTick: "#475569",
    chartCursor: "rgba(37, 99, 235, 0.06)",
    chartSubPrimary: "#0c625b",
    chartSubPeak: "#0f766e",
    isDefault: true,
  },
  {
    id: "titanium",
    name: "钛金流光",
    englishName: "Titanium Mist",
    tagline: "暖香槟 × 珠光银 × 玫瑰雾",
    description: "暖香槟与珠光银细腻金属雾感底色，搭配通透白磨砂玻璃与石墨黑主色",
    meshPreview:
      "radial-gradient(circle at 16% 14%, rgba(235,222,205,0.85) 0%, transparent 52%), radial-gradient(circle at 88% 18%, rgba(214,218,232,0.85) 0%, transparent 54%), radial-gradient(circle at 64% 90%, rgba(235,214,225,0.62) 0%, transparent 54%), linear-gradient(135deg, #f5f3ef 0%, #eceef2 100%)",
    swatchGradient: "linear-gradient(135deg, #e5d5c3 0%, #a1a1aa 52%, #18181b 100%)",
    accentGradient: "linear-gradient(135deg, #27272a 0%, #09090b 100%)",
    accentColor: "#18181b",
    accentSoft: "rgba(24, 24, 27, 0.10)",
    chartPrimary: "#27272a",
    chartSecondary: "#71717a",
    chartBarSoft: "rgba(63, 63, 70, 0.18)",
    chartStackMuted: "rgba(82, 82, 91, 0.34)",
    chartAxisTick: "#52525b",
    chartCursor: "rgba(24, 24, 27, 0.05)",
    chartSubPrimary: "#0c625b",
    chartSubPeak: "#0f766e",
  },
] as const;

export function isValidTheme(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

export function normalizeTheme(value: unknown): ThemeId {
  if (typeof value === "string") {
    const trimmed = value.trim().toLowerCase();
    if (isValidTheme(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_THEME;
}

export function getThemeOption(theme: ThemeId): ThemeOption {
  return THEME_OPTIONS.find((item) => item.id === theme) ?? THEME_OPTIONS[0];
}

export function parseThemeFromCookieString(cookieString: string | null | undefined): ThemeId | null {
  if (!cookieString) return null;
  const parts = cookieString.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const rawKey = part.slice(0, eqIndex).trim();
    if (rawKey !== THEME_COOKIE_NAME) continue;
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      const decoded = decodeURIComponent(rawValue).trim().toLowerCase();
      return isValidTheme(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function buildThemeCookieValue(theme: ThemeId): string {
  const safeTheme = normalizeTheme(theme);
  return `${THEME_COOKIE_NAME}=${safeTheme}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`;
}

export function readClientStoredTheme(deps?: {
  cookieString?: string | null;
  storage?: Pick<Storage, "getItem"> | null;
}): ThemeId {
  const cookieTheme = parseThemeFromCookieString(deps?.cookieString);
  if (cookieTheme) {
    return cookieTheme;
  }

  if (deps?.storage) {
    try {
      const stored = deps.storage.getItem(THEME_STORAGE_KEY);
      if (stored && isValidTheme(stored.trim().toLowerCase())) {
        return stored.trim().toLowerCase() as ThemeId;
      }
    } catch {
      // Ignore storage access errors in restricted browsing modes.
    }
  }

  return DEFAULT_THEME;
}

export function persistClientTheme(
  theme: ThemeId,
  deps?: {
    doc?: {
      cookie: string;
      documentElement: { dataset: Record<string, string | undefined> };
    } | null;
    storage?: Pick<Storage, "setItem"> | null;
  },
): ThemeId {
  const safeTheme = normalizeTheme(theme);
  const targetDoc =
    deps && "doc" in deps
      ? deps.doc
      : typeof document !== "undefined"
        ? document
        : null;

  if (targetDoc) {
    targetDoc.documentElement.dataset.theme = safeTheme;
    targetDoc.cookie = buildThemeCookieValue(safeTheme);
  }

  const targetStorage =
    deps && "storage" in deps
      ? deps.storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null;

  if (targetStorage) {
    try {
      targetStorage.setItem(THEME_STORAGE_KEY, safeTheme);
    } catch {
      // Ignore quota / private-mode storage errors.
    }
  }

  return safeTheme;
}
