import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../../features/http/classify";
import { readResource } from "../../../../../features/http/read";
import { EmptyBlock, FailureBlock, PageShell } from "../../../../../features/ui/blocks";
import type { ConflictPanel } from "../../../../../shared/api/types";
import { Button } from "../../../../../shared/ui/button";
import { Card } from "../../../../../shared/ui/card";
import { buildLoginHref } from "../../../../_lib/page-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "冲突面板",
};

export default async function ConflictsPage({
  params,
}: {
  params: Promise<{ slug: string; mrId: string }>;
}) {
  const { slug, mrId } = await params;
  const result = await readResource<ConflictPanel>(
    `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/conflicts`,
  );

  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(
        buildLoginHref(
          `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}/conflicts`,
        ),
      );
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="冲突面板">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }

  const panel = result.data;

  return (
    <PageShell title="冲突面板" description="主干与请求内容按段落并列展示">
      {panel.conflict_segments.length === 0 ? (
        <EmptyBlock message="主干已更新，但未涉及本请求的段落" />
      ) : (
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
                <p className="mt-sm text-body-sm text-on-surface-variant">
                  段落位置：{segment.anchor}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {panel.main_history.length === 0 ? null : (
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
      )}

      {/* 只有受限版返回 resubmit_action = true，不读取任何被禁字段（02-backend §9）。 */}
      {panel.resubmit_action ? (
        <Button variant="primary" size="md">
          解决后重新提交
        </Button>
      ) : null}
    </PageShell>
  );
}
