import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { shouldNotFound } from "../../features/http/classify";
import { readResource } from "../../features/http/read";
import { EmptyBlock, FailureBlock, PageShell } from "../../features/ui/blocks";
import type { PublicProject } from "../../shared/api/types";
import { formatUtcDate } from "../../shared/format/date";
import { orderPublicParagraphs } from "./paragraphs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "公开页",
};

// 免登录只读：只渲染已合并主干的公开投影，不出现状态条、自审标记、
// 分支 / 评论 / 历史入口（03-frontend §13、04-uiux §5）。
export default async function PublicProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await readResource<PublicProject>(
    `/api/public/projects/${encodeURIComponent(slug)}`,
  );

  if (result.kind === "failure") {
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="公开页">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }

  const project = result.data;
  const paragraphs = orderPublicParagraphs(project.paragraphs);

  return (
    <PageShell
      title={project.name}
      description={`第 ${project.version_no} 版 · ${formatUtcDate(project.updated_at)}`}
    >
      {project.intro === null || project.intro.length === 0 ? null : (
        <article className="font-serif text-manuscript-body text-on-surface">
          <p>{project.intro}</p>
        </article>
      )}
      {paragraphs.length === 0 ? (
        <EmptyBlock message="暂无正文" />
      ) : (
        <article className="space-y-md font-serif text-manuscript-body text-on-surface">
          {paragraphs.map((paragraph) => (
            <p key={paragraph.paragraph_id}>{paragraph.content}</p>
          ))}
        </article>
      )}
    </PageShell>
  );
}
