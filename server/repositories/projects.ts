import { and, countDistinct, eq, isNull, sql } from "drizzle-orm";

import type { ProjectRole } from "../../contracts/enums";
import { projectMembers, projects } from "../../db/schema";
import { INVALID_TRANSITION } from "./contract-bindings";
import { asUniqueViolation, type Executor, type Transaction } from "./db-types";
import type { LockTracker } from "./lock-order";
import type { RepoOutcome } from "./outcomes";
import { repoFailure, repoSuccess } from "./outcomes";

// 07 §8.2：禁止 SELECT *；项目对外只需 slug 与主干指针，内部细节不在这里扩散。
const projectPointerColumns = {
  id: projects.id,
  slug: projects.slug,
  name: projects.name,
  archivedAt: projects.archivedAt,
  mainRevisionSeq: projects.mainRevisionSeq,
  mainRevisionToken: projects.mainRevisionToken,
} as const;

export interface ProjectPointer {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly archivedAt: Date | null;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
}

export async function getProjectById(
  executor: Executor,
  projectId: string,
): Promise<ProjectPointer | null> {
  const rows = await executor
    .select(projectPointerColumns)
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getProjectBySlug(
  executor: Executor,
  slug: string,
): Promise<ProjectPointer | null> {
  const rows = await executor
    .select(projectPointerColumns)
    .from(projects)
    .where(eq(projects.slug, slug))
    .limit(1);
  return rows[0] ?? null;
}

// 02 §5 锁序第一步：项目行。合并链路与成员变化链路都以它为串行化起点。
export async function lockProject(
  transaction: Transaction,
  projectId: string,
  tracker?: LockTracker,
): Promise<ProjectPointer | null> {
  tracker?.acquire("project");
  const rows = await transaction
    .select(projectPointerColumns)
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

export interface AdvanceMainPointerInput {
  readonly projectId: string;
  readonly expectedSeq: number;
  readonly nextSeq: number;
  readonly nextToken: string;
  readonly tracker?: LockTracker | undefined;
}

// 主干指针的条件 UPDATE（CAS）：seq 匹配才落，返回影响行数。
// 影响 0 行说明另一条合并已推进主干，调用方按 02 §5 回到复检分支。
export async function advanceProjectMainPointer(
  transaction: Transaction,
  input: AdvanceMainPointerInput,
): Promise<number> {
  input.tracker?.acquire("project");
  const rows = await transaction
    .update(projects)
    .set({
      mainRevisionSeq: input.nextSeq,
      mainRevisionToken: input.nextToken,
      updatedAt: new Date(),
    })
    .where(and(eq(projects.id, input.projectId), eq(projects.mainRevisionSeq, input.expectedSeq)))
    .returning({ id: projects.id });
  return rows.length;
}

export interface MemberProjectEntry {
  readonly projectId: string;
  readonly slug: string;
  readonly name: string;
  readonly archivedAt: Date | null;
  readonly roles: readonly ProjectRole[];
}

export interface MemberProjectCursor {
  readonly sortKey: string;
  readonly id: string;
}

export interface MemberProjectPageRow extends MemberProjectEntry {
  readonly sortKey: string;
}

export interface MemberProjectPage {
  readonly rows: readonly MemberProjectPageRow[];
  readonly total: number;
}

const PROJECT_CREATED_SORT_KEY = sql<string>`to_char(${projects.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// 01 §5.1：跨项目视图以 user_id 为界，可见集合先下推 SQL 再游标分页（02 §10）。
export async function listProjectsForUserPage(
  executor: Executor,
  userId: string,
  page: { readonly limit: number; readonly cursor: MemberProjectCursor | null },
): Promise<MemberProjectPage> {
  const membershipCondition = and(
    eq(projectMembers.userId, userId),
    isNull(projectMembers.removedAt),
  );
  const cursorCondition =
    page.cursor === null
      ? undefined
      : sql`(${projects.createdAt}, ${projects.id}) > (${page.cursor.sortKey}::timestamptz, ${page.cursor.id}::text)`;
  const [rows, totalRows] = await Promise.all([
    executor
      .select({
        projectId: projects.id,
        slug: projects.slug,
        name: projects.name,
        archivedAt: projects.archivedAt,
        roles: sql<ProjectRole[]>`array_agg(distinct ${projectMembers.role}::text)`,
        sortKey: PROJECT_CREATED_SORT_KEY,
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .where(and(membershipCondition, cursorCondition))
      .groupBy(projects.id)
      .orderBy(projects.createdAt, projects.id)
      .limit(page.limit),
    executor
      .select({ total: countDistinct(projects.id) })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .where(membershipCondition),
  ]);

  return {
    rows: rows.map((row) => ({ ...row, roles: row.roles ?? [] })),
    total: totalRows[0]?.total ?? 0,
  };
}

export interface InsertProjectInput {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
}

const MAX_CAUSE_DEPTH = 5;

// ORM 会把驱动错误包一层并保留原始 cause（07 §4），唯一冲突的 SQLSTATE 在内层。
function unwrapUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (asUniqueViolation(current) !== null) {
      return true;
    }
    if (!(current instanceof Error) || current.cause === undefined) {
      return false;
    }
    current = current.cause;
  }
  return false;
}

// 02 §3.1：创建项目与 OWNER 成员行在 service 的同一事务内写入；
// 返回 null 表示 slug 唯一索引冲突，由 service 映射为 400 invalid_request。
export async function insertProject(
  transaction: Transaction,
  input: InsertProjectInput,
): Promise<ProjectPointer | null> {
  try {
    const rows = await transaction
      .insert(projects)
      .values({
        id: input.id,
        slug: input.slug,
        name: input.name,
        intro: input.intro,
        mainRevisionSeq: input.mainRevisionSeq,
        mainRevisionToken: input.mainRevisionToken,
      })
      .returning(projectPointerColumns);
    return rows[0] ?? null;
  } catch (error) {
    if (unwrapUniqueViolation(error)) {
      return null;
    }
    throw error;
  }
}

// 02 §8：归档是「最后一名成员退出」的副作用，仓储只提供事实写入，守卫在 service。
export async function archiveProject(
  transaction: Transaction,
  projectId: string,
  tracker?: LockTracker,
): Promise<RepoOutcome<{ readonly archivedAt: Date }>> {
  tracker?.acquire("project");
  const archivedAt = new Date();
  const rows = await transaction
    .update(projects)
    .set({ archivedAt, updatedAt: archivedAt })
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)))
    .returning({ id: projects.id });
  if (rows.length === 0) {
    return repoFailure(INVALID_TRANSITION);
  }
  return repoSuccess({ archivedAt });
}
