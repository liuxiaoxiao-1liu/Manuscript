import type { ReactNode } from "react";

import { Logo } from "../../shared/ui/logo";

const BRAND_COPY = {
  login: {
    headline: ["让每一次修改", "都有迹可循。"],
    body: "面向编辑部与作者团队的企业级稿件协作平台。分支 · 评审 · 合并 · 冲突，一条链路清楚到底。",
    quote: "稿件不是一次写完的，是一个版本一个版本谈出来的。",
  },
  register: {
    headline: ["把审稿意见，", "留在正确的位置。"],
    body: "创建账号后，你可以发起项目、邀请协作者，也可以在分支里提交修改，等待同行评审。",
    quote: "好的编辑流程，让作者知道下一步做什么。",
  },
} as const;

export type AuthMode = keyof typeof BRAND_COPY;

/**
 * 登录 / 注册分栏页（06-design-system「Public & auth pages」）：
 * 左侧 620px 品牌区 + 右侧 472px 玻璃表单卡，壁纸与 scrim 由 globals.css 提供。
 */
export function AuthPage({
  title,
  description,
  mode = "login",
  children,
}: {
  title: string;
  description: string;
  mode?: AuthMode | undefined;
  children: ReactNode;
}) {
  const copy = BRAND_COPY[mode];
  return (
    <div className="relative min-h-screen overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-28 bottom-[-140px] h-[440px] w-[440px] rounded-full bg-accent/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[380px] top-[-120px] hidden h-[340px] w-[340px] rounded-full bg-accent/10 blur-3xl lg:block"
      />
      <div className="relative z-10 grid min-h-screen lg:grid-cols-[620px_1fr]">
        <section className="hidden flex-col justify-between border-r border-line bg-panel px-16 py-14 backdrop-blur-xl lg:flex">
          <Logo subtitle size="md" />
          <div className="flex flex-col gap-8">
            <div className="flex flex-col gap-4">
              <h2 className="font-sans text-headline-lg font-bold tracking-tight text-on-surface">
                {copy.headline[0]}
                <br />
                {copy.headline[1]}
              </h2>
              <p className="max-w-[420px] text-body-md leading-7 text-on-surface-secondary">
                {copy.body}
              </p>
            </div>
            <figure className="glass-inset max-w-[420px] rounded-xl px-5 py-5 backdrop-blur-sm">
              <blockquote className="font-sans text-title-md font-medium leading-7 text-on-surface-variant">
                “{copy.quote}”
              </blockquote>
              <figcaption className="mt-4 text-body-sm text-on-surface-subtle">
                — 编辑部手记
              </figcaption>
            </figure>
          </div>
          <p className="text-[11px] tracking-wide text-on-surface-subtle">
            Slate Glass · 企业版 v2.0
          </p>
        </section>

        <main className="flex items-center justify-center px-5 py-10 lg:px-12">
          <div className="w-full max-w-[472px]">
            <div className="mb-8 lg:hidden">
              <Logo subtitle size="md" />
            </div>
            <div className="glass-card-strong rounded-2xl p-8 sm:p-10">
              <div className="flex flex-col gap-1.5">
                <h1 className="font-sans text-headline-md font-bold tracking-tight text-on-surface">
                  {title}
                </h1>
                <p className="text-body-sm text-on-surface-variant">{description}</p>
              </div>
              <div className="mt-7">{children}</div>
            </div>
            <p className="mt-6 text-center text-[11px] text-on-surface-subtle">
              Slate Glass · 企业版 v2.0
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
