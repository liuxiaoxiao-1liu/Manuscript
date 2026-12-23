import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ROLE } from "../../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../features/http/classify";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { Chip, FailureBlock, PageShell } from "../../../features/ui/blocks";
import type { ApiError } from "../../../shared/api/client";
import { buildListQuery } from "../../../shared/api/client";
import type {
  ListEnvelope,
  MemberList,
  ProjectOverview,
  SentInvitation,
} from "../../../shared/api/types";
import { Card } from "../../../shared/ui/card";
import { buildLoginHref, buildQueryString } from "../../_lib/page-auth";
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
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(membersResult.error.code)) {
      redirect(buildLoginHref(membersPath, query));
    }
    if (shouldNotFound(membersResult.error.code)) notFound();
    return (
      <PageShell title="成员列表">
        <FailureBlock error={membersResult.error} />
      </PageShell>
    );
  }
  if (overviewResult.kind === "failure") {
    if (shouldRedirectToLogin(overviewResult.error.code)) {
      redirect(buildLoginHref(membersPath, query));
    }
    if (shouldNotFound(overviewResult.error.code)) notFound();
    return (
      <PageShell title="成员列表">
        <FailureBlock error={overviewResult.error} />
      </PageShell>
    );
  }

  const members = membersResult.data;
  const project = overviewResult.data;
  // 管理入口显隐只依据服务端返回的 viewer_roles 与归档标记，不按角色字符串推断（03-frontend §6）。
  const canManage = project.viewer_roles.includes(ROLE.OWNER);

  // 发出的待处理邀请只对主编可见（01-common §5），服务端对非主编返回 404；入口按服务端字段决定是否拉取。
  let sentInvitations: readonly SentInvitation[] = [];
  let sentInvitationsTotal = 0;
  let sentInvitationsError: ApiError | null = null;
  let sentInvitationsNextHref: string | null = null;
  if (canManage) {
    const invitationsResult = await readResource<ListEnvelope<SentInvitation>>(
      buildListQuery(`${basePath}/invitations`, { cursor, snapshotToken }),
    );
    if (invitationsResult.kind === "failure") {
      if (shouldRedirectToLogin(invitationsResult.error.code)) {
        redirect(buildLoginHref(membersPath, query));
      }
      if (shouldNotFound(invitationsResult.error.code)) notFound();
      sentInvitationsError = invitationsResult.error;
    } else {
      sentInvitations = invitationsResult.data.items;
      sentInvitationsTotal = invitationsResult.data.total;
      sentInvitationsNextHref = nextPageHref(membersPath, invitationsResult.data);
    }
  }

  return (
    <PageShell title="成员列表" description="仅列出当前有效成员">
      <div className="flex flex-wrap items-center gap-sm">
        <p className="text-body-sm text-on-surface-variant">共 {members.total} 名成员</p>
        {project.archived ? <Chip tone="secondary">该项目已归档，仅可查看</Chip> : null}
      </div>
      <MembersManager
        slug={slug}
        members={members.items}
        canManage={canManage}
        readOnly={project.read_only}
        sentInvitations={sentInvitations}
        sentInvitationsTotal={sentInvitationsTotal}
        sentInvitationsError={sentInvitationsError}
        sentInvitationsNextHref={sentInvitationsNextHref}
      />
      <Card title="退出项目">
        <LeaveProjectButton
          slug={slug}
          currentPath={`/projects/${encodeURIComponent(slug)}/members`}
          readOnly={project.read_only}
        />
      </Card>
    </PageShell>
  );
}
