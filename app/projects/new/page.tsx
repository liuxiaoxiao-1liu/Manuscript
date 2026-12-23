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
      <Card className="max-w-2xl">
        <CreateProjectForm />
      </Card>
    </PageShell>
  );
}
