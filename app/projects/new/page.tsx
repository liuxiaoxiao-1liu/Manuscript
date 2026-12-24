import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import type { AuthSession } from "../../features/auth/api";
import { shouldNotFound, shouldRedirectToLogin } from "../../features/http/classify";
import { readResource } from "../../features/http/read";
import { FailureBlock, PageShell } from "../../features/ui/blocks";
import { Card } from "../../shared/ui/card";
import { buildLoginHref } from "../_lib/page-auth";
import { CreateProjectForm } from "./create-project-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "创建项目",
};

const AFTER_CREATE = [
  "你自动成为该项目的主编（OWNER），可邀请作者与审稿人。",
  "项目先只有主干 main，作者可创建分支开始写作。",
  "公开页 /p/<slug> 只展示已合并进主干的内容。",
];

const MERGE_FLOW = [
  { step: "1", title: "分支写作", desc: "作者在独立分支逐段修改。" },
  { step: "2", title: "提交评审", desc: "发起合并请求并指派审稿人。" },
  { step: "3", title: "主编裁决", desc: "通过后合并，冲突时逐段解决。" },
];

export default async function NewProjectPage() {
  // 创建项目是依赖登录的写入口：未登录在入口层直接跳登录并回本页（03-frontend §4、§5.1）。
  const result = await readResource<AuthSession>("/api/auth/session");
  if (result.kind === "failure") {
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/projects/new"));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="创建项目">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }

  return (
    <PageShell title="创建项目" description="创建后你将自动成为该项目的主编">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="基本信息">
          <CreateProjectForm />
        </Card>
        <aside className="space-y-4">
          <Card title="创建后">
            <ul className="space-y-2">
              {AFTER_CREATE.map((line) => (
                <li key={line} className="flex gap-2 text-body-sm text-on-surface-secondary">
                  <span
                    aria-hidden="true"
                    className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent"
                  />
                  {line}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="合并流程">
            <ol className="space-y-3">
              {MERGE_FLOW.map((item) => (
                <li key={item.step} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-outline-variant bg-white/[0.06] font-mono text-[11px] text-accent">
                    {item.step}
                  </span>
                  <div>
                    <p className="text-body-sm font-semibold text-on-surface">{item.title}</p>
                    <p className="mt-0.5 text-[12px] leading-5 text-on-surface-variant">
                      {item.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          <Card title="规则提示">
            <p className="text-body-sm leading-6 text-on-surface-variant">
              项目标识创建后不可修改；项目归档后全站只读，不能创建分支、提交合并请求或邀请成员。
            </p>
          </Card>
        </aside>
      </div>
    </PageShell>
  );
}
