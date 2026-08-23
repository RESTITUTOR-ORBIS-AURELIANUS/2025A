import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "烟幕干扰三维仿真平台",
  description: "在三维坐标系中模拟导弹、无人机、烟幕弹与目标视锥，并计算有效遮蔽时间。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
