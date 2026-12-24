import type { Metadata } from "next";
import Link from "next/link";

import { STATUS } from "../../../../features/contracts/values";
import { readResource } from "../../../../features/http/read";
import { mrEntries } from "../../../../features/mr/entries";
import { Chip, EmptyBlock, PageShell } from "../../../../features/ui/blocks";
import type {
  CommentListResult,
  MergeRequestDetail,
  ProjectOverview,
  ViewerRelation,
} from "../../../../shared/api/types";
import { closeReasonLabel } from "../../../../shared/mr/labels";
import { Button } from "../../../../shared/ui/button";
import { Card } from "../../../../shared/ui/card";
import { ProjectTabs } from "../../../../shared/ui/project-tabs";
import { StatusChip } from "../../../../shared/ui/status-chip";
import { renderPageFailure } from "../../../_lib/page-failure";
import { MrComments } from "./comments/mr-comments";
import { MrActions } from "./mr-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "合并请求",
};

// 共享层的 ViewerRelation 用 assignee 表示「被指派审稿人」（03-frontend §3）。
const COLLABORATOR_RELATION: ViewerRelation = "collaborator";

function MrSummaryCard({ mr }: { readonly mr: MergeRequestDetail }) {
  return (
    <Card title="请求信息">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={mr.status} viewerRelation={mr.viewer_relation} />
        {mr.close_reason === null ? null : (
          <Chip tone="secondary">{closeReasonLabel(mr.close_reason)}</Chip>
        )}
        {/* 自审标记只出现在 MR 列表徽章与详情状态条，公开页不出现（04-uiux §4）。 */}
        {mr.self_review ? <Chip tone="secondary">自审</Chip> : null}
        <Chip>第 {mr.round_number} 轮</Chip>
      </div>
      <dl className="mt-4 grid gap-3 text-body-sm sm:grid-cols-2">
        <div>
          <dt className="text-on-surface-variant">审稿人</dt>
          <dd className="mt-0.5 text-on-surface">
            {mr.assignee_id === null ? "尚未指派审稿人" : "已指派审稿人"}
          </dd>
        </div>
        <div>
          <dt className="text-on-surface-variant">合并请求编号</dt>
          <dd className="mt-0.5 break-all font-mono text-code-sm text-on-surface">#{mr.mr_id}</dd>
        </div>
      </dl>
    </Card>
  );
}

function MrActionSection({
  slug,
  mrId,
  mr,
  entries,
}: {
  readonly slug: string;
  readonly mrId: string;
  readonly mr: MergeRequestDetail;
  readonly entries: ReturnType<typeof mrEntries>;
}) {
  return (
    <Card title="可执行入口">
      {entries.length === 0 ? (
        <EmptyBlock message="当前状态下没有可执行的操作" />
      ) : (
        <MrActions
          slug={slug}
          mrId={mrId}
          status={mr.status}
          viewerRelations={mr.viewer_relations}
          mainRevisionToken={mr.main_revision_token}
          entries={entries}
        />
      )}
    </Card>
  );
}

export default async function MrDetailPage({
  params,
}: {
  params: Promise<{ slug: string; mrId: string }>;
}) {
  const { slug, mrId } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const mrPath = `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}`;
  // RSC 并行预取 MR 详情、首批评论（默认 scope=latest）与项目角色，避免首屏瀑布请求。
  const [result, commentsResult, overviewResult] = await Promise.all([
    readResource<MergeRequestDetail>(mrPath),
    readResource<CommentListResult>(`${mrPath}/comments?scope=latest`),
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
  ]);
  if (result.kind === "failure") {
    return renderPageFailure({ title: "合并请求", path: basePath, error: result.error });
  }
  const mr = result.data;
  const entries = mrEntries({ status: mr.status, viewerRelation: mr.viewer_relations });
  // 03 §8：讨论串状态切换仅发起人、被指派审稿人、主编可见（协作者调用会 403），
  // 以服务端返回的 viewer_relations 为准，不按角色字符串推断。
  const canToggleThread = mr.viewer_relations.some(
    (relation) => relation === "author" || relation === "assignee" || relation === "owner",
  );
  const isConflicted = mr.status === STATUS.approved_conflicted;
  const roles = overviewResult.kind === "ok" ? overviewResult.data.viewer_roles : undefined;
  return (
    <PageShell
      title="合并请求"
      description={`第 ${mr.round_number} 轮`}
      actions={
        <Link href={`${basePath}/rounds`}>
          <Button variant="secondary" size="sm">
            轮次对比
          </Button>
        </Link>
      }
    >
      {roles === undefined ? null : (
        <ProjectTabs slug={slug} active="merge-requests" roles={roles} />
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <MrActionSection slug={slug} mrId={mrId} mr={mr} entries={entries} />
          {isConflicted && mr.viewer_relation === COLLABORATOR_RELATION ? (
            <p className="text-body-sm text-on-surface-variant">发起人处理冲突中。</p>
          ) : null}
          <MrComments
            slug={slug}
            mrId={mrId}
            canToggleThread={canToggleThread}
            initialComments={commentsResult.kind === "ok" ? commentsResult.data : null}
          />
        </div>
        <aside className="space-y-4">
          <MrSummaryCard mr={mr} />
        </aside>
      </div>
    </PageShell>
  );
}
