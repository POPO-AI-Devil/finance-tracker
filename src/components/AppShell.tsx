"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Search, Settings, TrendingUp } from "lucide-react";
import { THEME_OPTIONS, useTheme } from "./ThemeProvider";

export const OPEN_NEW_PURCHASE_EVENT = "finance:open-new-purchase";

export const APP_NAV_ITEMS = [
  { href: "/", label: "总览" },
  { href: "/purchases", label: "购物流水" },
  { href: "/subscriptions", label: "订阅管理", hasReminderDot: true },
  { href: "/calendar", label: "续费日历" },
  { href: "/annual", label: "年度汇总" },
] as const;

export function isNavItemActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface NavIndicatorRect {
  left: number;
  width: number;
}

// Persists across any unexpected layout remounts so cross-route glides stay continuous
let lastKnownNavIndicatorRect: NavIndicatorRect | null = null;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AppShell({
  children,
  dbPath,
  dueSoonCount = 0,
}: {
  children?: React.ReactNode;
  dbPath: string;
  dueSoonCount?: number;
}) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const isSettingsActive = pathname.startsWith("/settings");

  const activeNavIndex = APP_NAV_ITEMS.findIndex((item) =>
    isNavItemActive(pathname, item.href),
  );

  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const hasMeasuredRef = useRef(false);
  const glideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [indicator, setIndicator] = useState<{
    left: number;
    width: number;
    visible: boolean;
    animated: boolean;
    gliding: boolean;
  }>({
    left: 0,
    width: 0,
    visible: false,
    animated: false,
    gliding: false,
  });

  useIsomorphicLayoutEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;

    const measureTarget = (): NavIndicatorRect | null => {
      if (activeNavIndex < 0) return null;
      const activeEl = itemRefs.current[activeNavIndex];
      if (!activeEl) return null;
      return {
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
      };
    };

    const target = measureTarget();
    const reducedMotion = prefersReducedMotion();

    if (!target) {
      setIndicator((prev) => ({
        ...prev,
        visible: false,
        gliding: false,
      }));
      hasMeasuredRef.current = true;
      return;
    }

    const previous = lastKnownNavIndicatorRect;
    const isInitialMountWithHistory =
      !hasMeasuredRef.current &&
      !reducedMotion &&
      previous !== null &&
      (Math.abs(previous.left - target.left) > 1 ||
        Math.abs(previous.width - target.width) > 1);

    let rafId: number | null = null;

    if (isInitialMountWithHistory && previous) {
      setIndicator({
        left: previous.left,
        width: previous.width,
        visible: true,
        animated: false,
        gliding: false,
      });
      rafId = window.requestAnimationFrame(() => {
        setIndicator({
          left: target.left,
          width: target.width,
          visible: true,
          animated: true,
          gliding: true,
        });
        if (glideTimerRef.current) clearTimeout(glideTimerRef.current);
        glideTimerRef.current = setTimeout(() => {
          setIndicator((prev) => ({ ...prev, gliding: false }));
        }, 230);
      });
    } else {
      const moved =
        hasMeasuredRef.current &&
        !reducedMotion &&
        previous !== null &&
        (Math.abs(previous.left - target.left) > 1 ||
          Math.abs(previous.width - target.width) > 1);

      setIndicator({
        left: target.left,
        width: target.width,
        visible: true,
        animated: hasMeasuredRef.current && !reducedMotion,
        gliding: moved,
      });

      if (moved) {
        if (glideTimerRef.current) clearTimeout(glideTimerRef.current);
        glideTimerRef.current = setTimeout(() => {
          setIndicator((prev) => ({ ...prev, gliding: false }));
        }, 230);
      }
    }

    lastKnownNavIndicatorRect = target;
    hasMeasuredRef.current = true;

    const handleResize = () => {
      const resized = measureTarget();
      if (!resized) return;
      if (
        lastKnownNavIndicatorRect &&
        Math.abs(resized.left - lastKnownNavIndicatorRect.left) <= 0.5 &&
        Math.abs(resized.width - lastKnownNavIndicatorRect.width) <= 0.5
      ) {
        return;
      }
      lastKnownNavIndicatorRect = resized;
      setIndicator((prev) => ({
        ...prev,
        left: resized.left,
        width: resized.width,
        visible: true,
        animated: false,
        gliding: false,
      }));
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(navEl);
    window.addEventListener("resize", handleResize);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [activeNavIndex]);

  useEffect(() => {
    return () => {
      if (glideTimerRef.current) {
        clearTimeout(glideTimerRef.current);
      }
    };
  }, []);

  function handleQuickSearch() {
    const searchEl = document.querySelector<HTMLElement>(
      '[data-quick-search="true"]',
    );
    if (searchEl) {
      searchEl.focus();
      if (searchEl instanceof HTMLInputElement) {
        searchEl.select();
      }
      return;
    }
    router.push("/purchases?focus=search");
  }

  return (
    <div
      data-app-shell-frame="fixed"
      className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-transparent text-[var(--lp-ink-primary)]"
    >
      <div className="w-full px-6 flex-1 min-h-0 flex flex-col">
        <header className="lp-glass-bar -mx-6 px-6 h-16 shrink-0 flex items-center justify-between gap-4 border-b">
          {/* Left: Brand Identity */}
          <div className="flex items-center md:flex-1 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-2.5 font-semibold text-[16px] tracking-[-0.015em] text-[var(--lp-ink-primary)] whitespace-nowrap shrink-0 rounded-[9px]"
            >
              <span
                className="w-[30px] h-[30px] rounded-[9px] lp-btn-primary inline-flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <TrendingUp className="w-4 h-4 stroke-[2.3]" />
              </span>
              <span>简账</span>
              <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
                CNY
              </span>
            </Link>
          </div>

          {/* Center: Spacious Frosted Nav Capsule with Liquid Glass Sliding Highlight */}
          <nav
            ref={navRef}
            aria-label="主导航"
            className="relative h-[44px] inline-flex items-center gap-1 bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] p-1 rounded-[14px] overflow-x-auto shadow-[inset_0_1px_0_rgba(255,255,255,0.88)] shrink-0 max-w-full"
          >
            <span
              data-nav-liquid-indicator="true"
              data-animated={indicator.animated ? "true" : "false"}
              data-gliding={indicator.gliding ? "true" : "false"}
              aria-hidden="true"
              className="lp-nav-liquid-indicator"
              style={{
                width: `${indicator.width}px`,
                transform: indicator.gliding
                  ? `translate3d(${indicator.left}px, 0, 0) scaleY(1.04)`
                  : `translate3d(${indicator.left}px, 0, 0) scaleY(1)`,
                opacity: indicator.visible ? 1 : 0,
              }}
            />

            {APP_NAV_ITEMS.map((item, idx) => {
              const active = idx === activeNavIndex;
              const showDot = "hasReminderDot" in item && item.hasReminderDot && dueSoonCount > 0;
              const useSsrFallbackBg = active && !indicator.visible;

              return (
                <Link
                  key={item.href}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative z-[1] h-[36px] min-w-[96px] px-5 rounded-[10px] text-[14px] whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                    active
                      ? `text-[var(--lp-ink-primary)] font-semibold ${
                          useSsrFallbackBg
                            ? "bg-[var(--lp-canvas)] shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                            : ""
                        }`
                      : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  <span>{item.label}</span>
                  {showDot && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-[var(--lp-warning-fg)] shrink-0"
                      title={`7 天内有 ${dueSoonCount} 项订阅提醒`}
                      aria-label={`7 天内有 ${dueSoonCount} 项订阅提醒`}
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Right: Search, Dual Theme Capsule, Settings */}
          <div className="flex items-center justify-end gap-2 md:flex-1 min-w-0 shrink-0">
            <button
              type="button"
              onClick={handleQuickSearch}
              title="快速搜索流水"
              aria-label="快速搜索流水"
              className="h-[38px] w-[38px] rounded-[10px] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border border-[var(--lp-glass-border)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>

            <div
              role="group"
              aria-label="切换外观主题"
              className="h-[38px] px-1.5 rounded-full bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] inline-flex items-center gap-1 shrink-0"
            >
              {THEME_OPTIONS.map((option) => {
                const active = theme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-label={`切换至${option.name}主题`}
                    aria-pressed={active}
                    title={`${option.name} · ${option.englishName}`}
                    onClick={() => setTheme(option.id)}
                    className={`w-[26px] h-[26px] rounded-full inline-flex items-center justify-center transition-all duration-150 cursor-pointer ${
                      active
                        ? "bg-[var(--lp-canvas)] shadow-[0_1px_3px_rgba(15,23,42,0.14)] ring-1 ring-[var(--lp-accent)]/40"
                        : "hover:bg-[var(--lp-surface-hover)] opacity-75 hover:opacity-100"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-[15px] h-[15px] rounded-full border border-white/80 shadow-[inset_0_1px_1px_rgba(255,255,255,0.65)]"
                      style={{ background: option.swatchGradient }}
                    />
                  </button>
                );
              })}
            </div>

            <Link
              href="/settings"
              title="分类与设置"
              aria-label="分类与设置"
              aria-current={isSettingsActive ? "page" : undefined}
              className={`h-[38px] w-[38px] rounded-[10px] border inline-flex items-center justify-center transition-colors duration-150 shrink-0 ${
                isSettingsActive
                  ? "bg-[var(--lp-accent-soft)] border-[var(--lp-accent)]/25 text-[var(--lp-accent-fg)]"
                  : "bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border-[var(--lp-glass-border)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
              }`}
            >
              <Settings className="w-4 h-4" />
            </Link>
          </div>
        </header>

        <main className="flex-1 min-w-0 min-h-0 flex flex-col py-4">{children}</main>

        <footer className="shrink-0 py-3 border-t border-[var(--lp-hairline)] flex items-center justify-between gap-3 text-xs text-[var(--lp-ink-muted)]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate" title={dbPath}>
              本机离线存储 · {dbPath} · 整数分精确记账 (CNY ¥)
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
