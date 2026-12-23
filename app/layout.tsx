import type { Metadata } from "next";
import type { ReactNode } from "react";

import "../contracts/tokens.css";
import "./globals.css";
import { AppNav } from "./features/auth/app-nav";

export const metadata: Metadata = {
  title: "Manuscript",
  description: "作者在分支写作，主编裁决合并请求，公开页只展示已合并主干。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-surface font-sans text-on-surface">
        <AppNav />
        {children}
      </body>
    </html>
  );
}
