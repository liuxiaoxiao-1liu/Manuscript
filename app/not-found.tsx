import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "资源不存在",
};

// 03-frontend.md §4 / 04-uiux.md §5.3：404 只有一套页面、一套文案，不区分「无权」与「不存在」。
// 通知点击后落到这里时，用第二段文案说明「内容已不可访问」（03-frontend.md §7）。
export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-2xl space-y-md px-margin py-xl">
      <h1 className="text-headline-md text-on-surface">资源不存在</h1>
      <p className="text-body-md text-on-surface-variant">内容不存在或已被移除。</p>
      <p className="text-body-sm text-on-surface-variant">从通知进入时，表示该内容已不可访问。</p>
      <Link
        href="/my-projects"
        className="inline-flex items-center rounded bg-primary px-md py-sm text-body-md text-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        返回我的项目
      </Link>
    </main>
  );
}
