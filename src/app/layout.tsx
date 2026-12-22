import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { getDisplayDbPath } from "@/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "个人记账本 | Finance Tracker",
  description: "本地个人记账工具：购物记录、订阅管理、月度支出统计看板",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const dbPath = getDisplayDbPath();
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">
        <AppShell dbPath={dbPath}>{children}</AppShell>
      </body>
    </html>
  );
}
