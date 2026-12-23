import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { STATUS } from "../../../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../features/http/classify";
import { readResource } from "../../../../features/http/read";
import { mrEntries } from "../../../../features/mr/entries";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../../../../features/ui/blocks";
import type { MergeRequestDetail, ViewerRelation } from "../../../../shared/api/types";
import { closeReasonLabel } from "../../../../shared/mr/labels";
import { Card } from "../../../../shared/ui/card";
import { StatusChip } from "../../../../shared/ui/status-chip";
import { buildLoginHref } from "../../../_lib/page-auth";
import { MrComments } from "./comments/mr-comments";
import { MrActions } from "./mr-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "合并请求",
};

// 共享层的 ViewerRelation 用 assignee 表示「被指派审稿人」（03-frontend §3）。
const COLLABORATOR_RELATION: ViewerRelation = "collaborator";

export default async function MrDetailPage({
  params,
}: {
  params: Promise<{ slug: string; mrId: string }>;
}) {
  const { slug, mrId } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;

  const mrPath = `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}`;
  const result = await readResource<MergeRequestDetail>(mrPath);

  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref(basePath));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="合并请求">
        <FailureBlock error={result.error} />
      </PageShell>
    );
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

      {isConflicted && mr.viewer_relation === COLLABORATOR_RELATION ? (
        <p className="text-body-sm text-on-surface-variant">发起人处理冲突中。</p>
      ) : null}

      <MrComments slug={slug} mrId={mrId} canToggleThread={canToggleThread} />
    </PageShell>
  );
}
