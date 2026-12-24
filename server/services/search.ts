/**
 * 项目内搜索（01 §5 第 19 行、01 §9 第 8 项、02 §10）。
 *
 * 可见性裁剪全部下推到 SQL：主主干段落对成员可见（tombstone 不命中），
 * 分支段落按 `branchVisibilityScope` 裁剪且只查分支头提交，评论按 `mrVisibilityScope`
 * 裁剪；先过滤再分页，`total` 与列表同源（02 §13 反面清单「先分页再过滤」）。
 */
import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";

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
import type { Executor } from "@server/repositories";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { loadProjectById, type ProjectReadModel } from "./read-store";
import { SNIPPET_MAX_LENGTH, buildSearchUnionSql, type SearchShape } from "./search-sql";

const SEARCH_QUERY_MIN_LENGTH = 1;
const SEARCH_QUERY_MAX_LENGTH = 100;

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
  readonly total_count: number;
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
    cursor === null ? sql`true` : sql`(p.sort_key, p.row_id) > (${cursor.sortKey}, ${cursor.id})`;
  // 先对完整可见结果集算 total_count 窗口，再按游标过滤取当前页：
  // 一次查询同时得到 total 与分页行，重扫描从两次降为一次。
  const result = await executor.execute<SearchRow>(sql`
    select p.kind, p.source, p.branch_id, p.paragraph_id, p.mr_id, p.comment_id,
           p.snippet, p.sort_key, p.row_id, p.total_count
    from (
      select u.kind, u.source, u.branch_id, u.paragraph_id, u.mr_id, u.comment_id,
             u.snippet, u.sort_key, u.row_id,
             count(*) over()::int as total_count
      from (${union}) u
    ) p
    where ${cursorCondition}
    order by p.sort_key asc, p.row_id asc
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

function toSearchCursor(cursor: CursorPayload | null): CursorPayload | null {
  return cursor === null ? null : { sortKey: requireStringSortKey(cursor), id: cursor.id };
}

function nextSearchCursor(
  secret: string,
  rows: readonly SearchRow[],
  pageRows: readonly SearchRow[],
): string | null {
  const lastRow = pageRows.at(-1);
  return rows.length > pageRows.length && lastRow !== undefined
    ? createCursorCodec(secret).encode({ sortKey: lastRow.sort_key, id: lastRow.row_id })
    : null;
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
  const secret = resolveSecret(deps);
  const { project, actor } = await authorizeProjectSearch(executor, projectId, actorId);
  const page = resolvePageQuery(query, {
    scope: queryScope(projectId, q),
    userId: actorId,
    secret,
    now: resolveNow(deps),
  });
  const shape: SearchShape = {
    projectId,
    mainRevisionSeq: project.snapshot.mainRevisionSeq,
    pattern: `%${escapeLikePattern(q)}%`,
    branchScope: branchVisibilityScope(project.snapshot, actor),
    mrScope: mrVisibilityScope(project.snapshot, actor),
  };
  const rows = await querySearchPage(executor, shape, toSearchCursor(page.cursor), page.pageSize);
  const pageRows = rows.slice(0, page.pageSize);
  // 游标越过末页时窗口查询无行可返回，此时仅补一次 count 取 total。
  const total =
    rows[0]?.total_count !== undefined
      ? Number(rows[0].total_count)
      : await countSearchRows(executor, shape);
  return createListEnvelope({
    items: pageRows.map(mapSearchRow),
    total,
    nextCursor: nextSearchCursor(secret, rows, pageRows),
    snapshotToken: page.snapshotToken,
  });
}
