import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../features/http/classify";
import { readResource } from "../../../../features/http/read";
import { Chip, FailureBlock, PageShell } from "../../../../features/ui/blocks";
import type { BranchDetail } from "../../../../shared/api/types";
import { Card } from "../../../../shared/ui/card";
import { buildLoginHref } from "../../../_lib/page-auth";
import { CommitEditor } from "./commit-editor";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "分支",
};

function BranchHeaderCard({ branch }: { readonly branch: BranchDetail }) {
  return (
    <Card>
      <div className="space-y-sm">
        <p className="font-mono text-code-sm text-on-surface">{branch.name}</p>
        <p className="text-body-sm text-on-surface-variant">所有者：{branch.owner_id}</p>
        <div className="flex flex-wrap items-center gap-sm">
          {/* 只读标记只依据服务端字段 abandoned_mark，不按角色推断（01-common §5.2、03-frontend §13）。 */}
          {branch.abandoned_mark ? <Chip tone="secondary">作者已离开·只读</Chip> : null}
          {/* 可写性只依据服务端 writable 字段，不按角色推断（03-frontend §5.1）。 */}
          {!branch.writable ? <Chip>只读</Chip> : null}
        </div>
      </div>
    </Card>
  );
}

export default async function BranchPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  const path = `/projects/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}`;
  const result = await readResource<BranchDetail>(
    `/api/projects/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}`,
  );
  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref(path));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="分支">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }
  const branch = result.data;
  return (
    <PageShell title="分支" description="分支写权限归分支所有者，主编对他人分支只读">
      <BranchHeaderCard branch={branch} />
      <Card title="内容">
        <CommitEditor
          // 服务端快照变化时通过 key 重新挂载编辑器，保证本地草稿与最新 props 同步。
          key={`${branch.writable ? "w" : "r"}:${JSON.stringify(branch.paragraphs)}`}
          slug={slug}
          branchId={branchId}
          initialParagraphs={branch.paragraphs}
          initialWritable={branch.writable}
        />
      </Card>
    </PageShell>
  );
}
