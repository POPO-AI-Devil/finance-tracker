import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { ThemeProvider } from "@/components/ThemeProvider";
import { getDisplayDbPath } from "@/db";
import { listSubscriptions } from "@/lib/queries";
import { normalizeTheme, THEME_COOKIE_NAME } from "@/lib/theme";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "简账 | Finance Tracker",
  description: "本地个人记账工具：购物记录、订阅管理、月度支出统计看板",
};

function getSafeDueSoonCount(): number {
  try {
    return listSubscriptions().dueSoonCount;
  } catch {
    return 0;
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const initialTheme = normalizeTheme(cookieStore.get(THEME_COOKIE_NAME)?.value);
  const dbPath = getDisplayDbPath();
  const dueSoonCount = getSafeDueSoonCount();

  return (
    <html lang="zh-CN" data-theme={initialTheme} className="h-full antialiased">
      <body className="min-h-full text-[var(--lp-ink-primary)]">
        <ThemeProvider initialTheme={initialTheme}>
          <AppShell dbPath={dbPath} dueSoonCount={dueSoonCount}>
            {children}
          </AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
