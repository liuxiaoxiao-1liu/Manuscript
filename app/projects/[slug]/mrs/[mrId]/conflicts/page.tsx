import type { Metadata } from "next";

import { readResource } from "../../../../../features/http/read";
import { Banner, EmptyBlock, PageShell } from "../../../../../features/ui/blocks";
import type { ConflictPanel } from "../../../../../shared/api/types";
import { Card } from "../../../../../shared/ui/card";
import { renderPageFailure } from "../../../../_lib/page-failure";
import { ResolveConflictButton } from "./resolve-conflict-button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "冲突面板",
};

function ConflictSegments({ panel }: { readonly panel: ConflictPanel }) {
  if (panel.conflict_segments.length === 0) {
    return <EmptyBlock message="主干已更新，但未涉及本请求的段落" />;
  }
  return (
    <ul className="space-y-4">
      {panel.conflict_segments.map((segment) => (
        <li key={segment.paragraph_id}>
          <Card title={<span className="font-mono text-code-sm">{segment.paragraph_id}</span>}>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-moss-line/50 bg-primary-fixed p-4">
                <h3 className="text-[11px] font-semibold tracking-wide text-moss-text">主干版本</h3>
                <p className="mt-2 font-serif text-manuscript-body text-on-surface">
                  {segment.main_content}
                </p>
              </div>
              <div className="rounded-xl border border-secondary/50 bg-secondary-fixed p-4">
                <h3 className="text-[11px] font-semibold tracking-wide text-on-secondary-fixed">
                  分支版本
                </h3>
                <p className="mt-2 font-serif text-manuscript-body text-on-surface">
                  {segment.branch_content}
                </p>
              </div>
            </div>
            <p className="mt-3 text-body-sm text-on-surface-subtle">
              段落位置：<span className="font-mono text-code-sm">{segment.anchor}</span>
            </p>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function ConflictHistory({ panel }: { readonly panel: ConflictPanel }) {
  if (panel.main_history.length === 0) return null;
  return (
    <Card title="主干历史">
      <ul className="space-y-1.5">
        {panel.main_history.map((entry) => (
          <li key={entry.version_no} className="text-body-sm text-on-surface-variant">
            第 {entry.version_no} 版 · {entry.date_utc}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default async function ConflictsPage({
  params,
}: {
  params: Promise<{ slug: string; mrId: string }>;
}) {
  const { slug, mrId } = await params;
  const path = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}/conflicts`;
  const result = await readResource<ConflictPanel>(
    `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/conflicts`,
  );
  if (result.kind === "failure") {
    return renderPageFailure({ title: "冲突面板", path, error: result.error });
  }
  const panel = result.data;
  const restricted = panel.resubmit_action;
  return (
    <PageShell title="冲突面板" description="主干与请求内容按段落并列展示">
      <Banner tone={restricted ? "warn" : "danger"}>
        {restricted
          ? "我的分支与主干存在冲突：请逐段处理冲突后重新提交，合并前不会写入主干。"
          : "合并请求与主干存在冲突：请主编逐段比较双边内容，决定采用主干、采用分支或手动编辑后合并。"}
      </Banner>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-4">
          <ConflictSegments panel={panel} />
          {/* 只有受限版返回 resubmit_action = true，不读取任何被禁字段（02-backend §9）。 */}
          {panel.resubmit_action ? (
            <Card title="解决后重新提交">
              <p className="mb-3 text-body-sm text-on-surface-variant">
                解决冲突后重新提交，将生成新的轮次；本轮评论保留在原轮次，不会丢失。
              </p>
              <ResolveConflictButton slug={slug} mrId={mrId} />
            </Card>
          ) : null}
        </div>
        <aside className="space-y-4">
          <Card title="合并影响">
            <p className="text-body-sm leading-6 text-on-surface-variant">
              冲突未解决前无法合并进主干；若主干在此期间再次更新，冲突范围会重新计算。
            </p>
          </Card>
          <ConflictHistory panel={panel} />
        </aside>
      </div>
    </PageShell>
  );
}
