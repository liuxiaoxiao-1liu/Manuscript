import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "./shared/ui/button";
import { Logo } from "./shared/ui/logo";

export const metadata: Metadata = {
  title: "Manuscript",
  description: "协作写作与合并审阅工作台",
};

const ENTRY_LINKS = [
  {
    href: "/my-projects",
    title: "我的项目",
    description: "查看你参与的项目、各自角色与归档状态。",
  },
  {
    href: "/notifications",
    title: "站内通知",
    description: "查看指派、评审、合并与邀请相关的事件提醒。",
  },
  {
    href: "/workbench",
    title: "审稿工作台",
    description: "集中处理指派给你评审与待你修改的合并请求。",
  },
];

const FLOW_STEPS = [
  {
    step: "01",
    title: "分支写作",
    description: "作者在独立分支里逐段修改，不打断主干。",
  },
  {
    step: "02",
    title: "提交评审",
    description: "发起合并请求并指派审稿人，意见留在具体段落。",
  },
  {
    step: "03",
    title: "主编裁决",
    description: "主编按规则合并进主干，公开页随之更新。",
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1160px] flex-col px-5 py-8 sm:px-page">
      <header className="flex items-center justify-between">
        <Logo subtitle />
        <nav className="flex items-center gap-2" aria-label="会话入口">
          <Link
            href="/login"
            className="rounded-[10px] px-3 py-2 text-body-sm text-on-surface-secondary hover:text-on-surface"
          >
            登录
          </Link>
          <Link
            href="/register"
            className="rounded-[10px] px-3 py-2 text-body-sm text-on-surface-secondary hover:text-on-surface"
          >
            注册
          </Link>
        </nav>
      </header>

      <main className="flex flex-1 flex-col gap-10 py-14">
        <section className="grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
          <div className="flex flex-col gap-5">
            <p className="section-label">Slate Glass · 企业版 v2.0</p>
            <h1 className="font-sans text-headline-lg font-bold tracking-tight text-on-surface">
              协作写作与合并审阅，
              <br />
              一条链路清楚到底。
            </h1>
            <p className="max-w-[560px] text-body-md leading-7 text-on-surface-secondary">
              作者在分支写作并提交合并请求，主编指派审稿人，审稿人通过或请求修改，主编合并进主干；公开页只展示已合并的主干内容。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Link href="/login">
                <Button variant="primary">进入工作台</Button>
              </Link>
              <Link href="/register">
                <Button variant="secondary">创建账号</Button>
              </Link>
            </div>
          </div>
          <div className="glass-card-strong rounded-2xl p-6">
            <p className="section-label">合并流程</p>
            <ol className="mt-4 flex flex-col gap-4">
              {FLOW_STEPS.map((item) => (
                <li key={item.step} className="flex gap-3">
                  <span className="font-mono text-code-sm text-accent">{item.step}</span>
                  <div>
                    <p className="text-body-md font-semibold text-on-surface">{item.title}</p>
                    <p className="mt-0.5 text-body-sm text-on-surface-variant">
                      {item.description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          {ENTRY_LINKS.map((entry) => (
            <Link
              key={entry.href}
              href={entry.href}
              className="glass-card group flex flex-col gap-1.5 rounded-xl p-5 transition-colors hover:border-outline-variant"
            >
              <span className="text-title-md font-semibold text-on-surface group-hover:text-accent">
                {entry.title}
              </span>
              <span className="text-body-sm text-on-surface-variant">{entry.description}</span>
            </Link>
          ))}
        </section>

        <p className="text-body-sm text-on-surface-subtle">
          公开页地址形如 /p/&lt;项目 slug&gt;，免登录只读。
        </p>
      </main>
    </div>
  );
}
