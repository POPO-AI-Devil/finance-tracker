import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildThemeCookieValue,
  DEFAULT_THEME,
  normalizeTheme,
  parseThemeFromCookieString,
  persistClientTheme,
  readClientStoredTheme,
  THEME_COOKIE_NAME,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  THEMES,
  ThemeProvider,
  useTheme,
} from "./ThemeProvider";

function ThemeProbe() {
  const { theme, themeOption, themes } = useTheme();
  return React.createElement(
    "div",
    {
      "data-current-theme": theme,
      "data-theme-name": themeOption.name,
      "data-theme-count": String(themes.length),
    },
    `${theme}:${themeOption.name}`,
  );
}

describe("ThemeProvider and dual glass theme tokens", () => {
  it("exports aurora and titanium themes with complete metadata and safe normalization", () => {
    expect(THEMES).toEqual(["aurora", "titanium"]);
    expect(DEFAULT_THEME).toBe("aurora");
    expect(THEME_OPTIONS.map((t) => t.id)).toEqual(["aurora", "titanium"]);
    expect(THEME_OPTIONS.map((t) => t.name)).toEqual(["晨曦冰雾", "钛金流光"]);

    expect(normalizeTheme("aurora")).toBe("aurora");
    expect(normalizeTheme("TITANIUM")).toBe("titanium");
    expect(normalizeTheme("  titanium ")).toBe("titanium");
    expect(normalizeTheme("dark")).toBe("aurora");
    expect(normalizeTheme("")).toBe("aurora");
    expect(normalizeTheme(null)).toBe("aurora");
    expect(normalizeTheme(undefined)).toBe("aurora");
  });

  it("parses and builds ft_theme cookie cleanly and prioritizes cookie over storage", () => {
    expect(buildThemeCookieValue("aurora")).toBe(
      `${THEME_COOKIE_NAME}=aurora; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
    expect(buildThemeCookieValue("titanium")).toBe(
      `${THEME_COOKIE_NAME}=titanium; Path=/; Max-Age=31536000; SameSite=Lax`,
    );

    expect(parseThemeFromCookieString("foo=bar; ft_theme=titanium; other=1")).toBe("titanium");
    expect(parseThemeFromCookieString("ft_theme=aurora")).toBe("aurora");
    expect(parseThemeFromCookieString("ft_theme=invalid")).toBeNull();
    expect(parseThemeFromCookieString("")).toBeNull();

    const memory = new Map<string, string>([[THEME_STORAGE_KEY, "titanium"]]);
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, val: string) => {
        memory.set(key, val);
      },
    };

    // Cookie takes precedence over localStorage
    expect(
      readClientStoredTheme({
        cookieString: "ft_theme=aurora",
        storage,
      }),
    ).toBe("aurora");

    // Falls back to localStorage when cookie is absent
    expect(
      readClientStoredTheme({
        cookieString: "",
        storage,
      }),
    ).toBe("titanium");

    // Falls back to default aurora when storage throws and cookie is absent
    expect(
      readClientStoredTheme({
        cookieString: "",
        storage: {
          getItem: () => {
            throw new Error("SecurityError");
          },
        },
      }),
    ).toBe("aurora");
  });

  it("persists theme to documentElement dataset, cookie, and localStorage safely", () => {
    const mockDoc = {
      cookie: "",
      documentElement: { dataset: {} as Record<string, string | undefined> },
    };
    const stored = new Map<string, string>();
    const mockStorage = {
      setItem: (key: string, value: string) => {
        stored.set(key, value);
      },
    };

    const result = persistClientTheme("titanium", {
      doc: mockDoc,
      storage: mockStorage,
    });

    expect(result).toBe("titanium");
    expect(mockDoc.documentElement.dataset.theme).toBe("titanium");
    expect(mockDoc.cookie).toBe("ft_theme=titanium; Path=/; Max-Age=31536000; SameSite=Lax");
    expect(stored.get(THEME_STORAGE_KEY)).toBe("titanium");

    // Does not throw when storage write fails
    expect(() =>
      persistClientTheme("aurora", {
        doc: mockDoc,
        storage: {
          setItem: () => {
            throw new Error("QuotaExceededError");
          },
        },
      }),
    ).not.toThrow();
    expect(mockDoc.documentElement.dataset.theme).toBe("aurora");
  });

  it("renders SSR context cleanly with initialTheme and falls back safely without provider", () => {
    const defaultHtml = renderToStaticMarkup(React.createElement(ThemeProbe));
    expect(defaultHtml).toContain('data-current-theme="aurora"');
    expect(defaultHtml).toContain("晨曦冰雾");

    const titaniumHtml = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialTheme: "titanium" },
        React.createElement(ThemeProbe),
      ),
    );
    expect(titaniumHtml).toContain('data-current-theme="titanium"');
    expect(titaniumHtml).toContain("钛金流光");
    expect(titaniumHtml).toContain('data-theme-count="2"');
  });

  it("defines complete aurora and titanium CSS tokens, Liquid Glass layers, and accessibility fallbacks", () => {
    const cssPath = path.resolve(process.cwd(), "src/app/globals.css");
    const css = fs.readFileSync(cssPath, "utf8");

    expect(css).toContain('[data-theme="aurora"]');
    expect(css).toContain('[data-theme="titanium"]');

    const requiredTokens = [
      "--lp-mesh-bg:",
      "--lp-glass-bar:",
      "--lp-glass-card:",
      "--lp-glass-table:",
      "--lp-glass-thead:",
      "--lp-glass-overlay:",
      "--lp-glass-border:",
      "--lp-glass-specular:",
      "--lp-glass-shadow:",
      "--lp-accent-gradient:",
      "--lp-accent-glow:",
      "--lp-accent-fg:",
      "--lp-chart-primary:",
      "--lp-chart-secondary:",
      "--lp-chart-bar-soft:",
      "--lp-ink-primary:",
      "--lp-ink-secondary:",
      "--lp-ink-muted:",
    ];
    for (const token of requiredTokens) {
      expect(css).toContain(token);
    }

    expect(css).toContain(".lp-glass-bar");
    expect(css).toContain(".lp-glass-card");
    expect(css).toContain(".lp-glass-table");
    expect(css).toContain(".lp-glass-thead");
    expect(css).toContain(".lp-glass-overlay");
    expect(css).toContain(".lp-btn-primary");
    expect(css).toContain(".lp-nav-liquid-indicator");

    // Accessibility media queries
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain("@media (prefers-contrast: more)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("backdrop-filter: none !important");
  });

  it("renders initial data-theme in RootLayout via cookie without inline scripts or dangerouslySetInnerHTML", () => {
    const layoutPath = path.resolve(process.cwd(), "src/app/layout.tsx");
    const layoutSrc = fs.readFileSync(layoutPath, "utf8");

    expect(layoutSrc).toContain("cookies()");
    expect(layoutSrc).toContain("data-theme={initialTheme}");
    expect(layoutSrc).toContain("ThemeProvider");
    expect(layoutSrc).not.toContain("dangerouslySetInnerHTML");
  });
});
