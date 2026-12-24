import type { Metadata } from "next";

import { readResource } from "../../../../../features/http/read";
import { EmptyBlock, PageShell } from "../../../../../features/ui/blocks";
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
    <ul className="space-y-sm">
      {panel.conflict_segments.map((segment) => (
        <li key={segment.paragraph_id}>
          <Card title={<span className="font-mono text-code-sm">{segment.paragraph_id}</span>}>
            <div className="grid gap-md sm:grid-cols-2">
              <div>
                <h3 className="text-label-md text-on-surface-variant">主干版本</h3>
                <p className="mt-xs font-serif text-manuscript-body text-on-surface">
                  {segment.main_content}
                </p>
              </div>
              <div>
                <h3 className="text-label-md text-on-surface-variant">分支版本</h3>
                <p className="mt-xs font-serif text-manuscript-body text-on-surface">
                  {segment.branch_content}
                </p>
              </div>
            </div>
            <p className="mt-sm text-body-sm text-on-surface-variant">段落位置：{segment.anchor}</p>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function ConflictHistory({ panel }: { readonly panel: ConflictPanel }) {
  if (panel.main_history.length === 0) return null;
  return (
    <section className="mt-lg">
      <h2 className="text-label-md text-on-surface-variant">主干历史</h2>
      <ul className="mt-sm space-y-xs">
        {panel.main_history.map((entry) => (
          <li key={entry.version_no} className="text-body-sm text-on-surface-variant">
            第 {entry.version_no} 版 · {entry.date_utc}
          </li>
        ))}
      </ul>
    </section>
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
  return (
    <PageShell title="冲突面板" description="主干与请求内容按段落并列展示">
      <ConflictSegments panel={panel} />
      <ConflictHistory panel={panel} />
      {/* 只有受限版返回 resubmit_action = true，不读取任何被禁字段（02-backend §9）。 */}
      {panel.resubmit_action ? <ResolveConflictButton slug={slug} mrId={mrId} /> : null}
    </PageShell>
  );
}
