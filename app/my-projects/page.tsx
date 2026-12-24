import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource } from "../features/http/read";
import { nextPageHref, readQueryValue } from "../features/lists/page-link";
import { buildLoginHref, buildQueryString } from "../projects/_lib/page-auth";
import { FailureBlock, PageShell } from "../features/ui/blocks";
import { buildListQuery } from "../shared/api/client";
import type { ListEnvelope, MyProject } from "../shared/api/types";
import { Button } from "../shared/ui/button";
import { StatCard } from "../shared/ui/stat-card";
import { ProjectsList } from "./projects-list";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "我的项目",
};

interface SearchParams {
  cursor?: string | string[];
  snapshot_token?: string | string[];
  q?: string | string[];
}

const readPaging = async (searchParams: Promise<SearchParams>) => {
  const params = await searchParams;
  return {
    cursor: readQueryValue(params.cursor),
    snapshotToken: readQueryValue(params.snapshot_token),
    q: readQueryValue(params.q) ?? "",
  };
};

function MyProjectsContent({
  data,
  nextHref,
  initialQuery,
}: {
  readonly data: ListEnvelope<MyProject>;
  readonly nextHref: string | null;
  readonly initialQuery: string;
}) {
  const managedCount = data.items.filter((project) => project.roles.includes("OWNER")).length;
  const joinedCount = data.items.filter((project) =>
    project.roles.some((r) => r !== "OWNER"),
  ).length;
  const archivedCount = data.items.filter((project) => project.archived).length;

  return (
    <PageShell
      title="我的项目"
      description="你参与的全部项目与各自角色，点击进入即可查看概览与合并请求"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/invitations">
            <Button variant="secondary" size="sm">
              收到的邀请
            </Button>
          </Link>
          <Link href="/projects/new">
            <Button variant="primary" size="sm">
              新建项目
            </Button>
          </Link>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="项目总数" value={data.total} hint="接口返回的 total，不前端重算" />
        <StatCard label="我管理的" value={managedCount} hint="当前页中角色为 OWNER 的项目" />
        <StatCard
          label="我参与的"
          value={joinedCount}
          hint={archivedCount > 0 ? `其中只读归档 ${archivedCount} 个` : "作者 / 审稿人 / 读者"}
        />
      </div>
      {/* total 来自接口字段，不在前端按筛选重算（03-frontend §5）。 */}
      <p className="text-body-sm text-on-surface-variant">共 {data.total} 个项目</p>
      <ProjectsList projects={data.items} initialQuery={initialQuery} />
      {nextHref === null ? null : (
        <Link href={nextHref} className="inline-block link-accent text-body-md">
          下一页
        </Link>
      )}
    </PageShell>
  );
}

export default async function MyProjectsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { cursor, snapshotToken, q } = await readPaging(searchParams);
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const result = await readResource<ListEnvelope<MyProject>>(
    buildListQuery("/api/my-projects", { cursor, snapshotToken }),
  );
  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/my-projects", query));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="我的项目">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }
  return (
    <MyProjectsContent
      data={result.data}
      nextHref={nextPageHref("/my-projects", result.data)}
      initialQuery={q}
    />
  );
}
