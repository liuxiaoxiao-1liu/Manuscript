/**
 * 只读服务的读模型装载：把仓储原语拼成领域层快照。
 *
 * 为什么批量查询写在这里：本次任务的改动边界限定在 `server/services/**`，
 * 而 `server/repositories/**` 缺少「批量协作者」「批量分支状态」「批量成员行」三类
 * 只读原语；逐条回查会触发 07 §8.2 禁止的 N+1，因此按批查询收敛在本文件。
 * 已登记为交付说明中的分层回写建议。
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type { ProjectRole } from "@contracts/enums";
import { PROJECT_ROLE } from "@contracts/enums";
import { branches, mergeRequestCollaborators, projectMembers, projects } from "@db/schema";
import type { MergeSnapshot, MrSnapshot, ProjectSnapshot } from "@server/domain";
import type { Executor, MemberRow, MergeRequestRow } from "@server/repositories";
import { getMr } from "@server/repositories";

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

async function readProjectRows(
  executor: Executor,
  projectId: string,
): Promise<ProjectRecord | null> {
  const rows = await executor
    .select(projectRecordColumns)
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

async function toReadModel(executor: Executor, record: ProjectRecord): Promise<ProjectReadModel> {
  const rows = await listActiveMemberRowsForProjects(executor, [record.id]);
  return { snapshot: buildProjectSnapshot(record, rows), name: record.name, intro: record.intro };
}

export async function loadProjectById(
  executor: Executor,
  projectId: string,
): Promise<ProjectReadModel | null> {
  const record = await readProjectRows(executor, projectId);
  return record === null ? null : toReadModel(executor, record);
}

export async function loadProjectBySlug(
  executor: Executor,
  slug: string,
): Promise<ProjectReadModel | null> {
  const rows = await executor
    .select(projectRecordColumns)
    .from(projects)
    .where(eq(projects.slug, slug))
    .limit(1);
  const record = rows[0];
  return record === undefined ? null : toReadModel(executor, record);
}

/** 01 §5.1「我的项目」批量装配：一次取全部项目指针，避免逐项目回查。 */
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

export async function listCollaboratorIdsByMr(
  executor: Executor,
  mrIds: readonly string[],
): Promise<Map<string, string[]>> {
  const grouped = new Map<string, string[]>();
  if (mrIds.length === 0) {
    return grouped;
  }
  const rows = await executor
    .select({
      mrId: mergeRequestCollaborators.mrId,
      userId: mergeRequestCollaborators.userId,
    })
    .from(mergeRequestCollaborators)
    .where(inArray(mergeRequestCollaborators.mrId, [...mrIds]))
    .orderBy(asc(mergeRequestCollaborators.createdAt), asc(mergeRequestCollaborators.userId));
  for (const row of rows) {
    const bucket = grouped.get(row.mrId);
    if (bucket === undefined) {
      grouped.set(row.mrId, [row.userId]);
      continue;
    }
    bucket.push(row.userId);
  }
  return grouped;
}

export interface BranchFacts {
  readonly ownerId: string;
  readonly abandoned: boolean;
}

export async function loadBranchFacts(
  executor: Executor,
  branchIds: readonly string[],
): Promise<Map<string, BranchFacts>> {
  const facts = new Map<string, BranchFacts>();
  if (branchIds.length === 0) {
    return facts;
  }
  const rows = await executor
    .select({
      id: branches.id,
      ownerId: branches.ownerId,
      abandoned: branches.abandonedMark,
    })
    .from(branches)
    .where(inArray(branches.id, [...branchIds]));
  for (const row of rows) {
    facts.set(row.id, { ownerId: row.ownerId, abandoned: row.abandoned });
  }
  return facts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 02 §2 的 `merge_snapshot` 是 JSONB：形状不可信，校验失败按「无快照」处理而非抛错。 */
export function toMergeSnapshot(value: Record<string, unknown> | null): MergeSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const { versionNo, mainRevisionSeq, mainRevisionToken, mergedAt, paragraphIds } = value;
  if (
    typeof versionNo !== "number" ||
    typeof mainRevisionSeq !== "number" ||
    typeof mainRevisionToken !== "string" ||
    typeof mergedAt !== "string" ||
    !Array.isArray(paragraphIds) ||
    !paragraphIds.every((item) => typeof item === "string")
  ) {
    return null;
  }
  return {
    versionNo,
    mainRevisionSeq,
    mainRevisionToken,
    mergedAt,
    paragraphIds: [...(paragraphIds as string[])],
  };
}

export function toMrSnapshot(
  row: MergeRequestRow,
  collaboratorIds: readonly string[],
  branch: BranchFacts | undefined,
): MrSnapshot {
  return {
    id: row.id,
    projectId: row.projectId,
    authorId: row.authorId,
    assigneeId: row.assigneeId,
    collaboratorIds: [...collaboratorIds],
    branchId: row.branchId,
    branchOwnerId: branch?.ownerId ?? "",
    branchAbandoned: branch?.abandoned ?? false,
    status: row.status,
    roundNumber: row.roundNumber,
    approvedBaseToken: row.approvedBaseToken,
    wasSelfReview: row.wasSelfReview,
    closeReason: row.closeReason,
    mergeSnapshot: toMergeSnapshot(row.mergeSnapshot),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface MrReadModel {
  readonly row: MergeRequestRow;
  readonly snapshot: MrSnapshot;
}

export async function loadMrById(executor: Executor, mrId: string): Promise<MrReadModel | null> {
  const row = await getMr(executor, mrId);
  if (row === null) {
    return null;
  }
  const collaborators = await listCollaboratorIdsByMr(executor, [row.id]);
  const branchFacts = await loadBranchFacts(executor, [row.branchId]);
  return {
    row,
    snapshot: toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts.get(row.branchId)),
  };
}

/** 批量装配：列表页一次取协作者与分支状态，避免逐行回查（07 §8.2）。 */
export async function toMrSnapshots(
  executor: Executor,
  rows: readonly MergeRequestRow[],
): Promise<MrSnapshot[]> {
  const collaborators = await listCollaboratorIdsByMr(
    executor,
    rows.map((row) => row.id),
  );
  const branchFacts = await loadBranchFacts(
    executor,
    rows.map((row) => row.branchId),
  );
  return rows.map((row) =>
    toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts.get(row.branchId)),
  );
}
