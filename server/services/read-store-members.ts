/**
 * 项目与成员读模型装载（01 §2、§5.1、§5.2）。
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { ProjectRole } from "@contracts/enums";
import { PROJECT_ROLE } from "@contracts/enums";
import { projectMembers, projects } from "@db/schema";
import type { ProjectSnapshot } from "@server/domain";
import type { Executor, MemberRow } from "@server/repositories";

export interface ProjectRecord {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly archivedAt: Date | null;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
}

/** 07 §8.2：禁止 `SELECT *`，列白名单显式列出（字段集合见 02 §2 `project` 表）。 */
const projectRecordColumns = {
  id: projects.id,
  slug: projects.slug,
  name: projects.name,
  intro: projects.intro,
  archivedAt: projects.archivedAt,
  mainRevisionSeq: projects.mainRevisionSeq,
  mainRevisionToken: projects.mainRevisionToken,
} as const;

export interface ProjectReadModel {
  readonly snapshot: ProjectSnapshot;
  readonly name: string;
  readonly intro: string | null;
}

const ROLE_ORDER: Readonly<Record<ProjectRole, number>> = Object.fromEntries(
  PROJECT_ROLE.map((role, index) => [role, index]),
) as Record<ProjectRole, number>;

export function sortRoles(roles: readonly ProjectRole[]): ProjectRole[] {
  return [...roles].sort((left, right) => ROLE_ORDER[left] - ROLE_ORDER[right]);
}

interface MemberBucket {
  joinedAt: Date;
  roles: ProjectRole[];
}

function groupMemberRows(rows: readonly MemberRow[]): Map<string, MemberBucket> {
  const grouped = new Map<string, MemberBucket>();
  for (const row of rows) {
    const bucket = grouped.get(row.userId);
    if (bucket === undefined) {
      grouped.set(row.userId, { joinedAt: row.joinedAt, roles: [row.role] });
      continue;
    }
    if (!bucket.roles.includes(row.role)) {
      bucket.roles.push(row.role);
    }
    if (row.joinedAt.getTime() < bucket.joinedAt.getTime()) {
      bucket.joinedAt = row.joinedAt;
    }
  }
  return grouped;
}

/** 01 §2：一个用户可持多角色，快照里按用户合并成一行。 */
export function buildProjectSnapshot(
  record: Pick<
    ProjectRecord,
    "id" | "slug" | "archivedAt" | "mainRevisionSeq" | "mainRevisionToken"
  >,
  rows: readonly MemberRow[],
): ProjectSnapshot {
  const grouped = groupMemberRows(rows);
  const members = [...grouped.entries()]
    .map(([userId, bucket]) => ({
      userId,
      roles: sortRoles(bucket.roles),
      joinedAt: bucket.joinedAt.toISOString(),
    }))
    .sort(
      (left, right) =>
        left.joinedAt.localeCompare(right.joinedAt) || left.userId.localeCompare(right.userId),
    );
  return {
    projectId: record.id,
    slug: record.slug,
    archived: record.archivedAt !== null,
    members,
    mainRevisionSeq: record.mainRevisionSeq,
    mainRevisionToken: record.mainRevisionToken,
  };
}

const joinedProjectColumns = {
  ...projectRecordColumns,
  memberUserId: projectMembers.userId,
  memberRole: projectMembers.role,
  memberJoinedAt: projectMembers.joinedAt,
  memberRemovedAt: projectMembers.removedAt,
} as const;

type JoinedProjectRow = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly archivedAt: Date | null;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
  readonly memberUserId: string | null;
  readonly memberRole: ProjectRole | null;
  readonly memberJoinedAt: Date | null;
  readonly memberRemovedAt: Date | null;
};

// 项目 + 有效成员一次 JOIN 取回，避免先查项目再查一次成员表（每个项目内请求少一次往返）。
function buildReadModelFromRows(rows: readonly JoinedProjectRow[]): ProjectReadModel | null {
  const first = rows[0];
  if (first === undefined) {
    return null;
  }
  const record: ProjectRecord = {
    id: first.id,
    slug: first.slug,
    name: first.name,
    intro: first.intro,
    archivedAt: first.archivedAt,
    mainRevisionSeq: first.mainRevisionSeq,
    mainRevisionToken: first.mainRevisionToken,
  };
  const members: MemberRow[] = [];
  for (const row of rows) {
    if (
      row.memberUserId === null ||
      row.memberRole === null ||
      row.memberJoinedAt === null ||
      row.memberRemovedAt !== null
    ) {
      continue;
    }
    members.push({
      userId: row.memberUserId,
      role: row.memberRole,
      joinedAt: row.memberJoinedAt,
      removedAt: null,
    });
  }
  return {
    snapshot: buildProjectSnapshot(record, members),
    name: record.name,
    intro: record.intro,
  };
}

async function loadProjectWhere(
  executor: Executor,
  condition: SQL,
): Promise<ProjectReadModel | null> {
  const rows = await executor
    .select(joinedProjectColumns)
    .from(projects)
    .leftJoin(
      projectMembers,
      and(eq(projectMembers.projectId, projects.id), isNull(projectMembers.removedAt)),
    )
    .where(condition)
    .orderBy(asc(projectMembers.joinedAt), asc(projectMembers.userId), asc(projectMembers.role));
  return buildReadModelFromRows(rows);
}

export async function loadProjectById(
  executor: Executor,
  projectId: string,
): Promise<ProjectReadModel | null> {
  return loadProjectWhere(executor, eq(projects.id, projectId));
}

export async function loadProjectBySlug(
  executor: Executor,
  slug: string,
): Promise<ProjectReadModel | null> {
  return loadProjectWhere(executor, eq(projects.slug, slug));
}

/** 01 §5.1「我的项目」批量装配：一次取当前页项目指针，避免逐项目回查。 */
export async function listProjectRecords(
  executor: Executor,
  projectIds: readonly string[],
): Promise<ProjectRecord[]> {
  if (projectIds.length === 0) {
    return [];
  }
  return executor
    .select(projectRecordColumns)
    .from(projects)
    .where(inArray(projects.id, [...projectIds]))
    .orderBy(asc(projects.createdAt), asc(projects.id));
}

export interface ProjectMemberRow extends MemberRow {
  readonly projectId: string;
}

export async function listActiveMemberRowsForProjects(
  executor: Executor,
  projectIds: readonly string[],
): Promise<ProjectMemberRow[]> {
  if (projectIds.length === 0) {
    return [];
  }
  return executor
    .select({
      projectId: projectMembers.projectId,
      userId: projectMembers.userId,
      role: projectMembers.role,
      joinedAt: projectMembers.joinedAt,
      removedAt: projectMembers.removedAt,
    })
    .from(projectMembers)
    .where(
      and(inArray(projectMembers.projectId, [...projectIds]), isNull(projectMembers.removedAt)),
    )
    .orderBy(asc(projectMembers.joinedAt), asc(projectMembers.userId), asc(projectMembers.role));
}

export interface ActiveMemberEntryRow {
  readonly userId: string;
  readonly roles: ProjectRole[];
  readonly joinedAt: Date;
}

/** 01 §5.2：成员列表只含有效成员，一行一人。 */
export function toActiveMemberEntries(rows: readonly MemberRow[]): ActiveMemberEntryRow[] {
  return [...groupMemberRows(rows).entries()]
    .map(([userId, bucket]) => ({
      userId,
      roles: sortRoles(bucket.roles),
      joinedAt: bucket.joinedAt,
    }))
    .sort(
      (left, right) =>
        left.joinedAt.getTime() - right.joinedAt.getTime() ||
        left.userId.localeCompare(right.userId),
    );
}
