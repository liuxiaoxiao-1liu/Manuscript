import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";

import "./globals.css";
import { AppNav } from "./features/auth/app-nav";

// 07 §11 / 06：本地自托管字体（latin 子集），构建与运行不依赖外网字体请求；
// 中文回退到系统衬线/无衬线字体栈（见 tokens.css 与 globals.css）。
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  variable: "--font-inter-loaded",
  weight: "400 700",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  variable: "--font-jetbrains-loaded",
  weight: "400 600",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Manuscript",
  description: "作者在分支写作，主编裁决合并请求，公开页只展示已合并主干。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} min-h-screen bg-surface font-sans text-on-surface`}
      >
        <AppNav />
        {children}
      </body>
    </html>
  );
}
