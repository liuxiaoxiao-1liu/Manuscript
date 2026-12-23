/**
 * 公开页读取（01 §5 公开页已合并主干、02 §10、02 §2.1.8）。
 *
 * 免登录、独立入口：只渲染已合并主干的当前版本，字段与段落键集都按白名单投影，
 * 不包含分支、评论、历史、自审标记与成员信息（05 §3.2 C3）。
 */
import { and, eq } from "drizzle-orm";

import { mainRevisions, projects } from "@db/schema";
import { notVisible } from "@server/http";
import { MAIN_REVISION_SOURCE, listBySource } from "@server/repositories";
import type { ParagraphVersionRow } from "@server/repositories";

import { resolveExecutor, type ReadServiceDeps } from "./deps";

export interface PublicParagraph {
  readonly paragraph_id: string;
  readonly position: number;
  readonly content: string;
}

export interface PublicProjectPage {
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly version_no: number;
  readonly main_revision_token: string;
  readonly updated_at: string;
  /** 与 `main_revision_token` 同值，供路由层设置 `ETag`（02 §10、05 §3 #5）。 */
  readonly revision_token: string;
  readonly paragraphs: readonly PublicParagraph[];
}

export interface PublicProjectRecord {
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
  readonly updatedAt: Date;
}

/** 02 §2.1.4 / §2.1.6：按 position 升序渲染，tombstone 行不输出、不泄露内部列。 */
export function projectPublicParagraphs(rows: readonly ParagraphVersionRow[]): PublicParagraph[] {
  return rows
    .filter((row) => !row.isTombstone)
    .sort((left, right) => left.position - right.position)
    .map((row) => ({
      paragraph_id: row.paragraphId,
      position: row.position,
      content: row.content,
    }));
}

export function toPublicProjectPage(
  project: PublicProjectRecord,
  versionNo: number,
  rows: readonly ParagraphVersionRow[],
): PublicProjectPage {
  return {
    slug: project.slug,
    name: project.name,
    intro: project.intro,
    version_no: versionNo,
    main_revision_token: project.mainRevisionToken,
    updated_at: project.updatedAt.toISOString(),
    revision_token: project.mainRevisionToken,
    paragraphs: projectPublicParagraphs(rows),
  };
}

const publicProjectColumns = {
  id: projects.id,
  slug: projects.slug,
  name: projects.name,
  intro: projects.intro,
  mainRevisionSeq: projects.mainRevisionSeq,
  mainRevisionToken: projects.mainRevisionToken,
  updatedAt: projects.updatedAt,
} as const;

export async function getPublicProject(
  slug: string,
  deps: ReadServiceDeps = {},
): Promise<PublicProjectPage> {
  const executor = resolveExecutor(deps);
  const rows = await executor
    .select(publicProjectColumns)
    .from(projects)
    .where(eq(projects.slug, slug))
    .limit(1);
  const project = rows[0];
  if (project === undefined) {
    throw notVisible();
  }

  const [revisionRows, versionRows] = await Promise.all([
    executor
      .select({ versionNo: mainRevisions.versionNo })
      .from(mainRevisions)
      .where(
        and(
          eq(mainRevisions.projectId, project.id),
          eq(mainRevisions.seq, project.mainRevisionSeq),
        ),
      )
      .limit(1),
    listBySource(executor, {
      projectId: project.id,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: String(project.mainRevisionSeq),
    }),
  ]);

  // 02 §9：版本号由主干版本行承载；无版本行时退化为项目指针值，不把内部 seq 暴露为额外字段。
  const versionNo = revisionRows[0]?.versionNo ?? project.mainRevisionSeq;
  return toPublicProjectPage(project, versionNo, versionRows);
}
