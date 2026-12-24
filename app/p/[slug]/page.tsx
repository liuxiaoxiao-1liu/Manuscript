import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Chip, FailureBlock } from "../../features/ui/blocks";
import { shouldNotFound } from "../../features/http/classify";
import { readResource } from "../../features/http/read";
import type { PublicProject } from "../../shared/api/types";
import { formatUtcDate } from "../../shared/format/date";
import { Button } from "../../shared/ui/button";
import { Logo } from "../../shared/ui/logo";
import { orderPublicParagraphs } from "./paragraphs";

export const dynamic = "force-dynamic";

// 同一次请求内 metadata 与页面复用同一次读取结果，避免重复查询公开页接口。
const loadPublicProject = cache((slug: string) =>
  readResource<PublicProject>(`/api/public/projects/${encodeURIComponent(slug)}`),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await loadPublicProject(slug);
  if (result.kind === "failure") {
    return { title: "公开页" };
  }
  const description =
    result.data.intro !== null && result.data.intro.length > 0
      ? result.data.intro
      : `第 ${result.data.version_no} 版已合并主干`;
  return {
    title: `${result.data.name} · Manuscript`,
    description,
  };
}

// 免登录只读：只渲染已合并主干的公开投影，不出现状态条、自审标记、
// 分支 / 评论 / 历史入口（03-frontend §13、04-uiux §5）。
export default async function PublicProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await loadPublicProject(slug);

  if (result.kind === "failure") {
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <main className="mx-auto w-full max-w-[1160px] px-5 py-10">
        <FailureBlock error={result.error} />
      </main>
    );
  }

  const project = result.data;
  const paragraphs = orderPublicParagraphs(project.paragraphs);
  const hasIntro = project.intro !== null && project.intro.length > 0;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1160px] flex-col px-5 sm:px-page">
      <header className="flex h-[60px] items-center justify-between gap-4">
        <Logo subtitle={false} />
        <nav aria-label="公开页导航" className="hidden items-center gap-1 sm:flex">
          <a
            href="#article"
            className="rounded-[10px] border border-outline-variant bg-white/[0.08] px-3 py-1.5 text-body-sm font-semibold text-on-surface"
          >
            正文
          </a>
          <a
            href="#toc"
            className="rounded-[10px] px-3 py-1.5 text-body-sm text-on-surface-secondary hover:text-on-surface"
          >
            本期目录
          </a>
          <a
            href="#about"
            className="rounded-[10px] px-3 py-1.5 text-body-sm text-on-surface-secondary hover:text-on-surface"
          >
            关于本刊
          </a>
        </nav>
        <Link href="/login">
          <Button variant="secondary" size="sm">
            登录
          </Button>
        </Link>
      </header>

      <main className="flex-1 py-8">
        <section className="pb-8">
          <p className="section-label">公开页 · 已合并主干</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <h1 className="font-sans text-headline-lg font-bold tracking-tight text-on-surface">
              {project.name}
            </h1>
            <Chip tone="moss">已合入主干</Chip>
          </div>
          <p className="mt-2 text-body-sm text-on-surface-variant">
            第 {project.version_no} 版 · {formatUtcDate(project.updated_at)}
          </p>
          {hasIntro ? (
            <p className="mt-4 max-w-[760px] text-body-md leading-7 text-on-surface-secondary">
              {project.intro}
            </p>
          ) : null}
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <article id="article" className="glass-card rounded-2xl p-6 sm:p-10">
            {paragraphs.length === 0 ? (
              <p className="py-10 text-center text-body-md text-on-surface-variant">暂无正文</p>
            ) : (
              <div className="space-y-5 font-serif text-manuscript-body text-on-surface">
                {paragraphs.map((paragraph) => (
                  <p key={paragraph.paragraph_id} id={`paragraph-${paragraph.paragraph_id}`}>
                    {paragraph.content}
                  </p>
                ))}
              </div>
            )}
          </article>

          <aside className="space-y-4">
            <section id="toc" className="glass-card rounded-xl p-5">
              <p className="section-label">本期目录</p>
              {paragraphs.length === 0 ? (
                <p className="mt-3 text-body-sm text-on-surface-variant">暂无正文</p>
              ) : (
                <ol className="mt-3 space-y-2.5">
                  {paragraphs.map((paragraph, index) => (
                    <li key={paragraph.paragraph_id}>
                      <a
                        href={`#paragraph-${paragraph.paragraph_id}`}
                        className="flex gap-2 text-body-sm text-on-surface-secondary hover:text-accent"
                      >
                        <span className="font-mono text-code-sm text-on-surface-subtle">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="line-clamp-2">{paragraph.content}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section id="about" className="glass-card rounded-xl p-5">
              <p className="section-label">关于本刊</p>
              <p className="mt-3 text-body-sm leading-6 text-on-surface-variant">
                本页仅展示已合并进主干的最新版本；分支、评论、历史入口与成员信息不在公开范围。
              </p>
              <p className="mt-3 font-mono text-code-sm text-on-surface-subtle">
                /p/{project.slug}
              </p>
            </section>
          </aside>
        </div>

        <p className="mt-8 border-t border-line pt-4 text-[11px] leading-5 text-on-surface-subtle">
          统一原则：公开页只展示已合并主干，任何分支修改在主编合并前不会出现在这里。
        </p>
      </main>
    </div>
  );
}
