/**
 * 项目内搜索（01 §5 第 19 行、01 §9 第 8 项、02 §10）。
 *
 * 可见性裁剪全部下推到 SQL：主主干段落对成员可见（tombstone 不命中），
 * 分支段落按 `branchVisibilityScope` 裁剪且只查分支头提交，评论按 `mrVisibilityScope`
 * 裁剪；先过滤再分页，`total` 与列表同源（02 §13 反面清单「先分页再过滤」）。
 */
import { createHash } from "node:crypto";

import { or, sql, type SQL } from "drizzle-orm";

import type { BranchVisibilityScope, MrVisibilityScope } from "@server/domain";
import {
  actorOf,
  branchVisibilityScope,
  decideResourceAccess,
  effectiveRoles,
  isActiveMember,
  mrVisibilityScope,
} from "@server/domain";
import {
  ERROR_CODES,
  HttpBoundaryError,
  createListEnvelope,
  createCursorCodec,
  notVisible,
  type CursorPayload,
  type ListEnvelope,
} from "@server/http";
import { BRANCH_COMMIT_SOURCE, MAIN_REVISION_SOURCE } from "@server/repositories";
import type { Executor } from "@server/repositories";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { loadProjectById, type ProjectReadModel } from "./read-store";

const SEARCH_QUERY_MIN_LENGTH = 1;
const SEARCH_QUERY_MAX_LENGTH = 100;
const SNIPPET_MAX_LENGTH = 200;

export interface ProjectSearchQuery extends PageQuery {
  readonly q?: string | null;
}

export interface MainParagraphSearchItem {
  readonly kind: "paragraph";
  readonly source: "main";
  readonly paragraph_id: string;
  readonly snippet: string;
}

export interface BranchParagraphSearchItem {
  readonly kind: "paragraph";
  readonly source: "branch";
  readonly branch_id: string;
  readonly paragraph_id: string;
  readonly snippet: string;
}

export interface CommentSearchItem {
  readonly kind: "comment";
  readonly mr_id: string;
  readonly comment_id: string;
  readonly snippet: string;
}

export type ProjectSearchItem =
  MainParagraphSearchItem | BranchParagraphSearchItem | CommentSearchItem;

export type ProjectSearchResult = ListEnvelope<ProjectSearchItem>;

function invalidRequest(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason } });
}

/** 01 §8：查询参数非法归 invalid_request；q 去首尾空白后 1–100 字符。 */
export function normalizeSearchQuery(raw: string | null | undefined): string {
  if (typeof raw !== "string") {
    throw invalidRequest("q-missing");
  }
  const trimmed = raw.trim();
  if (trimmed.length < SEARCH_QUERY_MIN_LENGTH || trimmed.length > SEARCH_QUERY_MAX_LENGTH) {
    throw invalidRequest("q-length");
  }
  return trimmed;
}

/** LIKE 通配符 `%` `_` `\` 必须按字面量匹配（任务口径），由 SQL 的 ESCAPE '\' 解释。 */
export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function orConditions(conditions: readonly SQL[]): SQL {
  const combined = or(...conditions);
  return combined ?? sql`false`;
}

function branchScopeCondition(scope: BranchVisibilityScope): SQL {
  if (scope.kind === "all") {
    return sql`true`;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("owner")) {
    parts.push(sql`b.owner_id = ${scope.userId}`);
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(sql`exists (
      select 1 from merge_request_collaborators mrc
      join merge_requests mr_branch on mr_branch.id = mrc.mr_id
      where mr_branch.branch_id = b.id
        and mr_branch.project_id = b.project_id
        and mrc.user_id = ${scope.userId}
    )`);
  }
  if (scope.relations.includes("assignee")) {
    parts.push(sql`exists (
      select 1 from merge_requests mr_branch
      where mr_branch.branch_id = b.id
        and mr_branch.project_id = b.project_id
        and mr_branch.assignee_id = ${scope.userId}
    )`);
  }
  return orConditions(parts);
}

function mrScopeCondition(scope: MrVisibilityScope): SQL {
  if (scope.kind === "all") {
    return sql`true`;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("author")) {
    parts.push(sql`mr.author_id = ${scope.userId}`);
  }
  if (scope.relations.includes("assignee")) {
    parts.push(sql`mr.assignee_id = ${scope.userId}`);
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(sql`exists (
      select 1 from merge_request_collaborators mrc
      where mrc.mr_id = mr.id and mrc.user_id = ${scope.userId}
    )`);
  }
  return orConditions(parts);
}

interface SearchShape {
  readonly projectId: string;
  readonly mainRevisionSeq: number;
  readonly pattern: string;
  readonly branchScope: BranchVisibilityScope;
  readonly mrScope: MrVisibilityScope;
}

/**
 * 三类结果按统一列 `UNION ALL`：排序键前缀 `0:main` / `1:branch` / `2:comment`，
 * 保证顺序稳定且不依赖随机 UUID 的时间戳；`row_id` 提供复合游标的第二列。
 */
function buildSearchUnionSql(shape: SearchShape): SQL {
  const mainSelect = sql`
    select 'paragraph'::text as kind,
           'main'::text as source,
           null::text as branch_id,
           pv.paragraph_id::text as paragraph_id,
           null::text as mr_id,
           null::text as comment_id,
           left(pv.content, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('0:main:' || lpad(pv.position::text, 10, '0') || ':' || pv.paragraph_id) as sort_key,
           ('main:' || pv.paragraph_id) as row_id
    from paragraph_versions pv
    where pv.project_id = ${shape.projectId}
      and pv.source_type = ${MAIN_REVISION_SOURCE}
      and pv.source_id = ${String(shape.mainRevisionSeq)}
      and pv.is_tombstone = false
      and pv.content ilike ${shape.pattern} escape '\\'
  `;
  const branchSelect = sql`
    select 'paragraph'::text as kind,
           'branch'::text as source,
           b.id::text as branch_id,
           pv.paragraph_id::text as paragraph_id,
           null::text as mr_id,
           null::text as comment_id,
           left(pv.content, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('1:branch:' || b.id || ':' || lpad(pv.position::text, 10, '0') || ':' || pv.paragraph_id) as sort_key,
           ('branch:' || b.id || ':' || pv.paragraph_id) as row_id
    from branches b
    join lateral (
      select bc.id from branch_commits bc where bc.branch_id = b.id order by bc.seq desc limit 1
    ) head on true
    join paragraph_versions pv
      on pv.project_id = b.project_id
     and pv.source_type = ${BRANCH_COMMIT_SOURCE}
     and pv.source_id = head.id
    where b.project_id = ${shape.projectId}
      and pv.is_tombstone = false
      and pv.content ilike ${shape.pattern} escape '\\'
      and ${branchScopeCondition(shape.branchScope)}
  `;
  const commentSelect = sql`
    select 'comment'::text as kind,
           null::text as source,
           null::text as branch_id,
           null::text as paragraph_id,
           mr.id::text as mr_id,
           c.id::text as comment_id,
           left(c.body, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('2:comment:' || mr.id || ':' || c.id) as sort_key,
           ('comment:' || c.id) as row_id
    from comments c
    join merge_requests mr on mr.id = c.mr_id
    where mr.project_id = ${shape.projectId}
      and c.body ilike ${shape.pattern} escape '\\'
      and ${mrScopeCondition(shape.mrScope)}
  `;
  return sql`${mainSelect} union all ${branchSelect} union all ${commentSelect}`;
}

// 用 type 而非 interface：`execute<T>` 约束 T extends Record<string, unknown>。
// 同时所有列显式写出，兼容 noUncheckedIndexedAccess。
type SearchRow = {
  readonly kind: string;
  readonly source: string | null;
  readonly branch_id: string | null;
  readonly paragraph_id: string | null;
  readonly mr_id: string | null;
  readonly comment_id: string | null;
  readonly snippet: string;
  readonly sort_key: string;
  readonly row_id: string;
};

function requireText(value: string | null, field: string): string {
  if (value === null) {
    throw new Error(`project search 行缺少字段：${field}`);
  }
  return value;
}

function mapSearchRow(row: SearchRow): ProjectSearchItem {
  const snippet = row.snippet.slice(0, SNIPPET_MAX_LENGTH);
  if (row.kind === "comment") {
    return {
      kind: "comment",
      mr_id: requireText(row.mr_id, "mr_id"),
      comment_id: requireText(row.comment_id, "comment_id"),
      snippet,
    };
  }
  if (row.source === "branch") {
    return {
      kind: "paragraph",
      source: "branch",
      branch_id: requireText(row.branch_id, "branch_id"),
      paragraph_id: requireText(row.paragraph_id, "paragraph_id"),
      snippet,
    };
  }
  return {
    kind: "paragraph",
    source: "main",
    paragraph_id: requireText(row.paragraph_id, "paragraph_id"),
    snippet,
  };
}

async function querySearchPage(
  executor: Executor,
  shape: SearchShape,
  cursor: CursorPayload | null,
  limit: number,
): Promise<SearchRow[]> {
  const union = buildSearchUnionSql(shape);
  const cursorCondition =
    cursor === null ? sql`true` : sql`(u.sort_key, u.row_id) > (${cursor.sortKey}, ${cursor.id})`;
  const result = await executor.execute<SearchRow>(sql`
    select u.kind, u.source, u.branch_id, u.paragraph_id, u.mr_id, u.comment_id,
           u.snippet, u.sort_key, u.row_id
    from (${union}) u
    where ${cursorCondition}
    order by u.sort_key asc, u.row_id asc
    limit ${limit + 1}::int
  `);
  return result.rows;
}

async function countSearchRows(executor: Executor, shape: SearchShape): Promise<number> {
  const union = buildSearchUnionSql(shape);
  const result = await executor.execute<{ total: number }>(sql`
    select count(*)::int as total from (${union}) u
  `);
  return Number(result.rows[0]?.total ?? 0);
}

async function authorizeProjectSearch(
  executor: Executor,
  projectId: string,
  actorId: string,
): Promise<{ readonly project: ProjectReadModel; readonly actor: ReturnType<typeof actorOf> }> {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const roles = effectiveRoles(project.snapshot, actorId);
  if (!isActiveMember(project.snapshot, actorId) || roles.length === 0) {
    throw notVisible();
  }
  const actor = actorOf(actorId);
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor,
    resource: "project_search",
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  return { project, actor };
}

function queryScope(projectId: string, q: string): string {
  const digest = createHash("sha256").update(q, "utf8").digest("hex").slice(0, 16);
  return `project_search:${projectId}:${digest}`;
}

export async function searchProject(
  actorId: string | null,
  projectId: string,
  query: ProjectSearchQuery = {},
  deps: ReadServiceDeps = {},
): Promise<ProjectSearchResult> {
  const q = normalizeSearchQuery(query.q);
  if (actorId === null) {
    throw notVisible();
  }
  const executor = resolveExecutor(deps);
  const { project, actor } = await authorizeProjectSearch(executor, projectId, actorId);
  const page = resolvePageQuery(query, {
    scope: queryScope(projectId, q),
    userId: actorId,
    secret: resolveSecret(deps),
    now: resolveNow(deps),
  });
  const cursor =
    page.cursor === null
      ? null
      : { sortKey: requireStringSortKey(page.cursor), id: page.cursor.id };
  const shape: SearchShape = {
    projectId,
    mainRevisionSeq: project.snapshot.mainRevisionSeq,
    pattern: `%${escapeLikePattern(q)}%`,
    branchScope: branchVisibilityScope(project.snapshot, actor),
    mrScope: mrVisibilityScope(project.snapshot, actor),
  };
  const [rows, total] = await Promise.all([
    querySearchPage(executor, shape, cursor, page.pageSize),
    countSearchRows(executor, shape),
  ]);
  const pageRows = rows.slice(0, page.pageSize);
  const lastRow = pageRows.at(-1);
  const nextCursor =
    rows.length > page.pageSize && lastRow !== undefined
      ? createCursorCodec(resolveSecret(deps)).encode({
          sortKey: lastRow.sort_key,
          id: lastRow.row_id,
        })
      : null;
  return createListEnvelope({
    items: pageRows.map(mapSearchRow),
    total,
    nextCursor,
    snapshotToken: page.snapshotToken,
  });
}
