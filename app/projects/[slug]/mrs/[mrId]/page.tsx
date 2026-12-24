import type { Metadata } from "next";
import Link from "next/link";

import { STATUS } from "../../../../features/contracts/values";
import { readResource } from "../../../../features/http/read";
import { mrEntries } from "../../../../features/mr/entries";
import { Chip, EmptyBlock, PageShell } from "../../../../features/ui/blocks";
import type {
  CommentListResult,
  MergeRequestDetail,
  ViewerRelation,
} from "../../../../shared/api/types";
import { closeReasonLabel } from "../../../../shared/mr/labels";
import { Card } from "../../../../shared/ui/card";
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

function MrSummaryCard({
  mr,
  basePath,
}: {
  readonly mr: MergeRequestDetail;
  readonly basePath: string;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-sm">
        <StatusChip status={mr.status} viewerRelation={mr.viewer_relation} />
        {mr.close_reason === null ? null : (
          <Chip tone="secondary">{closeReasonLabel(mr.close_reason)}</Chip>
        )}
        {/* 自审标记只出现在 MR 列表徽章与详情状态条，公开页不出现（04-uiux §4）。 */}
        {mr.self_review ? <Chip tone="secondary">自审</Chip> : null}
      </div>
      <dl className="mt-md grid gap-sm text-body-sm sm:grid-cols-2">
        <div>
          <dt className="text-on-surface-variant">审稿人</dt>
          <dd className="text-on-surface">
            {mr.assignee_id === null ? "尚未指派审稿人" : "已指派审稿人"}
          </dd>
        </div>
      </dl>
      <p className="mt-md">
        <Link
          href={`${basePath}/rounds`}
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          轮次对比
        </Link>
      </p>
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
    <section className="space-y-sm">
      <h2 className="font-serif text-title-md text-on-surface">可执行入口</h2>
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
    </section>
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
  // RSC 并行预取 MR 详情与首批评论（默认 scope=latest），避免评论区块首屏再发起客户端瀑布请求。
  const [result, commentsResult] = await Promise.all([
    readResource<MergeRequestDetail>(mrPath),
    readResource<CommentListResult>(`${mrPath}/comments?scope=latest`),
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
  return (
    <PageShell title="合并请求" description={`第 ${mr.round_number} 轮`}>
      <MrSummaryCard mr={mr} basePath={basePath} />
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
    </PageShell>
  );
}
