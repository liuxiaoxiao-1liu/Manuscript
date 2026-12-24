"use client";

import { useEffect } from "react";

import { Button } from "./shared/ui/button";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // 仅记录摘要与 digest，不向界面展示堆栈或内部信息（07 §4）。
    console.error("页面渲染失败", { digest: error.digest, name: error.name });
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-[1160px] items-center justify-center px-5 py-12">
      <div className="glass-card-strong w-full max-w-[520px] rounded-2xl p-8">
        <p className="font-sans text-[48px] font-bold leading-none tracking-tight text-on-surface-subtle">
          500
        </p>
        <h1 className="mt-4 font-sans text-headline-md font-bold text-on-surface">页面加载失败</h1>
        <p className="mt-2 text-body-md text-on-surface-variant">
          请稍后重试；多次失败时可携带请求编号反馈。
        </p>
        <div className="mt-6">
          <Button variant="primary" onClick={reset}>
            重试
          </Button>
        </div>
      </div>
    </main>
  );
}
