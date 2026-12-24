import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { ROLE } from "../../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../features/http/classify";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { Chip, PageShell } from "../../../features/ui/blocks";
import type { ApiError } from "../../../shared/api/client";
import { buildListQuery } from "../../../shared/api/client";
import type {
  ListEnvelope,
  MemberList,
  ProjectOverview,
  SentInvitation,
} from "../../../shared/api/types";
import { Card } from "../../../shared/ui/card";
import { ProjectTabs } from "../../../shared/ui/project-tabs";
import { buildLoginHref, buildQueryString } from "../../_lib/page-auth";
import { renderPageFailure } from "../../_lib/page-failure";
import { LeaveProjectButton } from "../leave-project-button";
import { MembersManager } from "./members-manager";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "成员列表",
};

interface SearchParams {
  cursor?: string | string[];
  snapshot_token?: string | string[];
}

const readPaging = async (searchParams: Promise<SearchParams>) => {
  const params = await searchParams;
  return {
    cursor: readQueryValue(params.cursor),
    snapshotToken: readQueryValue(params.snapshot_token),
  };
};

async function loadSentInvitations(input: {
  readonly basePath: string;
  readonly membersPath: string;
  readonly query: string;
  readonly cursor: string | null;
  readonly snapshotToken: string | null;
}) {
  const result = await readResource<ListEnvelope<SentInvitation>>(
    buildListQuery(`${input.basePath}/invitations`, {
      cursor: input.cursor,
      snapshotToken: input.snapshotToken,
    }),
  );
  if (result.kind === "failure") {
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref(input.membersPath, input.query));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return {
      items: [] as readonly SentInvitation[],
      total: 0,
      error: result.error as ApiError | null,
      nextHref: null as string | null,
    };
  }
  return {
    items: result.data.items,
    total: result.data.total,
    error: null,
    nextHref: nextPageHref(input.membersPath, result.data),
  };
}

function MembersContent({
  slug,
  membersPath,
  members,
  project,
  canManage,
  sent,
}: {
  readonly slug: string;
  readonly membersPath: string;
  readonly members: MemberList;
  readonly project: ProjectOverview;
  readonly canManage: boolean;
  readonly sent: Awaited<ReturnType<typeof loadSentInvitations>>;
}) {
  return (
    <PageShell
      title="成员列表"
      description="仅列出当前有效成员"
      actions={
        <div className="flex items-center gap-2">
          <Chip tone="primary">共 {members.total} 名成员</Chip>
          {project.archived ? <Chip tone="secondary">该项目已归档，仅可查看</Chip> : null}
        </div>
      }
    >
      <ProjectTabs slug={slug} active="members" roles={project.viewer_roles} />
      <MembersManager
        slug={slug}
        members={members.items}
        canManage={canManage}
        readOnly={project.read_only}
        sentInvitations={sent.items}
        sentInvitationsTotal={sent.total}
        sentInvitationsError={sent.error}
        sentInvitationsNextHref={sent.nextHref}
      />
      <Card title="退出项目">
        <LeaveProjectButton slug={slug} currentPath={membersPath} readOnly={project.read_only} />
      </Card>
    </PageShell>
  );
}

export default async function MembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const basePath = `/api/projects/${encodeURIComponent(slug)}`;
  const membersPath = `/projects/${encodeURIComponent(slug)}/members`;
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const [membersResult, overviewResult] = await Promise.all([
    readResource<MemberList>(`${basePath}/members`),
    readResource<ProjectOverview>(basePath),
  ]);
  if (membersResult.kind === "failure") {
    return renderPageFailure({
      title: "成员列表",
      path: membersPath,
      query,
      error: membersResult.error,
    });
  }
  if (overviewResult.kind === "failure") {
    return renderPageFailure({
      title: "成员列表",
      path: membersPath,
      query,
      error: overviewResult.error,
    });
  }
  const project = overviewResult.data;
  // 管理入口显隐只依据服务端返回的 viewer_roles 与归档标记，不按角色字符串推断（03-frontend §6）。
  const canManage = project.viewer_roles.includes(ROLE.OWNER);
  // 发出的待处理邀请只对主编可见（01-common §5），服务端对非主编返回 404；入口按服务端字段决定是否拉取。
  const sent = canManage
    ? await loadSentInvitations({ basePath, membersPath, query, cursor, snapshotToken })
    : { items: [], total: 0, error: null, nextHref: null };
  return (
    <MembersContent
      slug={slug}
      membersPath={membersPath}
      members={membersResult.data}
      project={project}
      canManage={canManage}
      sent={sent}
    />
  );
}
