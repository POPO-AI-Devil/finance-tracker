import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { getDisplayDbPath } from "@/db";
import { listSubscriptions } from "@/lib/queries";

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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const dbPath = getDisplayDbPath();
  const dueSoonCount = getSafeDueSoonCount();

  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)]">
        <AppShell dbPath={dbPath} dueSoonCount={dueSoonCount}>
          {children}
        </AppShell>
      </body>
    </html>
  );
}
