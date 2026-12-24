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
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-md px-margin py-xl">
      <h1 className="font-serif text-headline-md text-on-surface">页面加载失败</h1>
      <p className="text-body-md text-on-surface-variant">
        请稍后重试；多次失败时可携带请求编号反馈。
      </p>
      <div>
        <Button variant="primary" onClick={reset}>
          重试
        </Button>
      </div>
    </main>
  );
}
