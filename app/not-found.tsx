import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "./shared/ui/button";
import { Logo } from "./shared/ui/logo";

export const metadata: Metadata = {
  title: "资源不存在",
};

const TYPICAL_CASES = [
  "链接拼写有误，或项目已被改名。",
  "你的成员身份已被移除，或分支已归档。",
  "合并请求、评论或邀请链接已不可访问。",
];

// 03-frontend.md §4 / 04-uiux.md §5.3：404 只有一套页面、一套文案，不区分「无权」与「不存在」。
// 通知点击后落到这里时，用第二段文案说明「内容已不可访问」（03-frontend.md §7）。
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[80vh] w-full max-w-[1160px] flex-col items-center justify-center px-5 py-12">
      <div className="glass-card-strong w-full max-w-[560px] rounded-2xl p-8 sm:p-10">
        <Logo subtitle size="sm" />
        <p className="mt-8 font-sans text-[64px] font-bold leading-none tracking-tight text-on-surface-subtle">
          404
        </p>
        <h1 className="mt-4 font-sans text-headline-md font-bold text-on-surface">资源不存在</h1>
        <p className="mt-2 text-body-md text-on-surface-variant">内容不存在或已被移除。</p>
        <p className="mt-1 text-body-sm text-on-surface-variant">
          从通知进入时，表示该内容已不可访问。
        </p>
        <div className="glass-inset mt-6 rounded-xl p-4">
          <p className="section-label">典型场景</p>
          <ul className="mt-3 flex flex-col gap-2">
            {TYPICAL_CASES.map((item) => (
              <li key={item} className="flex gap-2 text-body-sm text-on-surface-secondary">
                <span
                  aria-hidden="true"
                  className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-outline"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-7 flex flex-wrap gap-3">
          <Link href="/my-projects">
            <Button variant="primary">返回我的项目</Button>
          </Link>
          <Link href="/">
            <Button variant="secondary">返回首页</Button>
          </Link>
        </div>
        <p className="mt-6 border-t border-line pt-4 text-[11px] leading-5 text-on-surface-subtle">
          统一原则：无权访问与内容不存在返回相同页面与文案，避免泄露资源是否存在。
        </p>
      </div>
    </main>
  );
}
