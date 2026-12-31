"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  buildThemeCookieValue,
  DEFAULT_THEME,
  getThemeOption,
  isValidTheme,
  normalizeTheme,
  parseThemeFromCookieString,
  persistClientTheme,
  readClientStoredTheme,
  THEME_COOKIE_NAME,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  THEMES,
  type ThemeId,
  type ThemeOption,
} from "@/lib/theme";

export {
  buildThemeCookieValue,
  DEFAULT_THEME,
  getThemeOption,
  isValidTheme,
  normalizeTheme,
  parseThemeFromCookieString,
  persistClientTheme,
  readClientStoredTheme,
  THEME_COOKIE_NAME,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  THEMES,
  type ThemeId,
  type ThemeOption,
};

export interface ThemeContextValue {
  theme: ThemeId;
  themeOption: ThemeOption;
  themes: readonly ThemeOption[];
  setTheme: (next: ThemeId) => void;
  toggleTheme: () => void;
}

const DEFAULT_CONTEXT: ThemeContextValue = {
  theme: DEFAULT_THEME,
  themeOption: getThemeOption(DEFAULT_THEME),
  themes: THEME_OPTIONS,
  setTheme: () => {},
  toggleTheme: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_CONTEXT);

export function ThemeProvider({
  initialTheme = DEFAULT_THEME,
  children,
}: {
  initialTheme?: ThemeId;
  children?: ReactNode;
}) {
  const safeInitial = normalizeTheme(initialTheme);
  const [theme, setThemeState] = useState<ThemeId>(safeInitial);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }

    const cookieTheme = parseThemeFromCookieString(document.cookie);
    const resolved = cookieTheme
      ? cookieTheme
      : readClientStoredTheme({
          cookieString: document.cookie,
          storage: window.localStorage,
        });

    document.documentElement.dataset.theme = resolved;
    if (!cookieTheme) {
      document.cookie = buildThemeCookieValue(resolved);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage access failures.
    }

    if (resolved !== safeInitial) {
      const frame = window.requestAnimationFrame(() => {
        setThemeState(resolved);
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [safeInitial]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY || !event.newValue) return;
      const next = normalizeTheme(event.newValue);
      document.documentElement.dataset.theme = next;
      document.cookie = buildThemeCookieValue(next);
      setThemeState(next);
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setTheme = useCallback((next: ThemeId) => {
    const safeNext = persistClientTheme(next);
    setThemeState(safeNext);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeId = prev === "aurora" ? "titanium" : "aurora";
      return persistClientTheme(next);
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeOption: getThemeOption(theme),
      themes: THEME_OPTIONS,
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
