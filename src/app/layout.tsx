import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "个人记账 | Finance Tracker",
  description: "个人记账工具：购物记录、订阅管理、月度统计看板",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
