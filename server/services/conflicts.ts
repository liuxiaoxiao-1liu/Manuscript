/**
 * 冲突面板双视图读取（01 §5 第 14 行、02 §9、02 §2.1.7、02 §2.1.8、05 §3 #6）。
 * 两版是独立入口、独立 DTO、独立投影路径：受限版在构造阶段就只写入白名单字段，
 * 不存在「先构造全量再删键」的中间对象（02 §9 受限版约束）。
 */
import { and, asc, eq } from "drizzle-orm";
import { mainRevisions, mergeRequests } from "@db/schema";
import {
  actorOf,
  computeChangedSets,
  conflictPanelScope,
  decideResourceAccess,
} from "@server/domain";
import type { ContentSnapshot, ParagraphSnapshotEntry, SnapshotTriple } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";
import {
  APPROVED_CONFLICTED,
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  MERGED,
  findRevisionByToken,
  getBranchHeadCommitId,
  getMrRound,
  listBySource,
} from "@server/repositories";
import type { Executor, ParagraphVersionRow } from "@server/repositories";
import { resolveExecutor, type ReadServiceDeps } from "./deps";
import { loadMrById, loadProjectById, toMergeSnapshot } from "./read-store";
import type { MrReadModel, ProjectReadModel } from "./read-store";

export type OwnerConflictSegment = {
  readonly paragraph_id: string;
  readonly main_content: string;
  readonly branch_content: string;
  readonly anchor: number;
};
export type AuthorConflictSegment = OwnerConflictSegment;
export type OwnerOtherConflict = { readonly paragraph_id: string; readonly mr_id: string };
export type OwnerSegmentOwner = { readonly paragraph_id: string; readonly owner_id: string };
export type OwnerMainHistoryEntry = {
  readonly version_no: number;
  readonly date_utc: string;
  readonly source_mr_id: string | null;
};
export type AuthorMainHistoryEntry = { readonly version_no: number; readonly date_utc: string };
export type OwnerConflictPanel = {
  readonly scope: "owner_full";
  readonly conflict_segments: readonly OwnerConflictSegment[];
  readonly competing_mr_ids: readonly string[];
  readonly queue_position: number | null;
  readonly other_conflicts: readonly OwnerOtherConflict[];
  readonly segment_owners: readonly OwnerSegmentOwner[];
  readonly main_history: readonly OwnerMainHistoryEntry[];
  readonly resubmit_action: false;
};
export type AuthorConflictPanel = {
  readonly conflict_segments: readonly AuthorConflictSegment[];
  readonly main_history: readonly AuthorMainHistoryEntry[];
  readonly resubmit_action: true;
};
/** 受限版递归禁键扫描的键集：02 §9 禁止列 + 内部/来源标识。 */
export const AUTHOR_RESTRICTED_FORBIDDEN_KEYS: readonly string[] =
  "competing_mr_ids queue_position other_conflicts segment_owners source_mr_id source_id source_type mr_id branch_id author_id owner_id assignee_id collaborator_ids".split(
    " ",
  );
export function findForbiddenKeysDeep(value: unknown, forbiddenKeys: readonly string[]): string[] {
  const forbidden = new Set(forbiddenKeys);
  const hits = new Set<string>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node !== "object" || node === null) {
      continue;
    }
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if (forbidden.has(key)) {
        hits.add(key);
      }
      stack.push(child);
    }
  }
  return [...hits].sort();
}
/** 02 §2.1.7 两侧变更集求交 + 02 §2.1.4 按主干 position 升序。 */
function conflictRows(triple: SnapshotTriple) {
  const changed = computeChangedSets(triple);
  const branchChanged = new Set(changed.branchChangedParagraphIds);
  const current = new Map(triple.current.entries.map((entry) => [entry.paragraphId, entry]));
  const head = new Map(triple.head.entries.map((entry) => [entry.paragraphId, entry]));
  return changed.mainChangedParagraphIds
    .filter((id) => branchChanged.has(id))
    .map((id) => {
      const mainEntry = current.get(id);
      const branchEntry = head.get(id);
      return {
        paragraphId: id,
        mainContent: mainEntry?.content ?? "",
        branchContent: branchEntry?.content ?? "",
        anchor: mainEntry?.position ?? branchEntry?.position ?? 0,
      };
    })
    .sort(
      (left, right) =>
        left.anchor - right.anchor || left.paragraphId.localeCompare(right.paragraphId),
    );
}
/** 主编全量版独立投影：所有键在构造时就固定，不裁剪任何其他 DTO。 */
export function projectOwnerConflictPanel(input: {
  readonly triple: SnapshotTriple;
  readonly mainHistory: readonly OwnerMainHistoryEntry[];
  readonly competing_mr_ids?: readonly string[];
  readonly queue_position?: number | null;
  readonly other_conflicts?: readonly OwnerOtherConflict[];
  readonly segment_owners?: readonly OwnerSegmentOwner[];
}): OwnerConflictPanel {
  const segments = conflictRows(input.triple).map((row) => ({
    paragraph_id: row.paragraphId,
    main_content: row.mainContent,
    branch_content: row.branchContent,
    anchor: row.anchor,
  }));
  return {
    scope: "owner_full",
    conflict_segments: segments,
    competing_mr_ids: [...(input.competing_mr_ids ?? [])],
    queue_position: input.queue_position ?? null,
    other_conflicts: [...(input.other_conflicts ?? [])],
    segment_owners: [...(input.segment_owners ?? [])],
    main_history: input.mainHistory.map((entry) => ({
      version_no: entry.version_no,
      date_utc: entry.date_utc,
      source_mr_id: entry.source_mr_id,
    })),
    resubmit_action: false,
  };
}
/** 发起人受限版独立投影：白名单键逐个构造，不接收也不裁剪全量 DTO。 */
export function projectAuthorConflictPanel(input: {
  readonly triple: SnapshotTriple;
  readonly mainHistory: readonly AuthorMainHistoryEntry[];
}): AuthorConflictPanel {
  const segments = conflictRows(input.triple).map((row) => ({
    paragraph_id: row.paragraphId,
    main_content: row.mainContent,
    branch_content: row.branchContent,
    anchor: row.anchor,
  }));
  return {
    conflict_segments: segments,
    main_history: input.mainHistory.map((entry) => ({
      version_no: entry.version_no,
      date_utc: entry.date_utc,
    })),
    resubmit_action: true,
  };
}
const EMPTY_SNAPSHOT: ContentSnapshot = { entries: [] };
const toEntry = (row: ParagraphVersionRow): ParagraphSnapshotEntry => ({
  paragraphId: row.paragraphId,
  position: row.position,
  content: row.content,
  contentHash: row.contentHash,
  isTombstone: row.isTombstone,
});
async function loadMainSnapshot(
  executor: Executor,
  projectId: string,
  seq: number,
): Promise<ContentSnapshot> {
  if (!Number.isInteger(seq) || seq <= 0) {
    return EMPTY_SNAPSHOT;
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(seq),
  });
  return { entries: rows.map(toEntry) };
}
async function loadApprovedBaseSnapshot(
  executor: Executor,
  projectId: string,
  token: string | null,
): Promise<ContentSnapshot> {
  if (token === null || token === "") {
    return EMPTY_SNAPSHOT;
  }
  const revision = await findRevisionByToken(executor, token);
  if (revision === null || revision.projectId !== projectId) {
    return EMPTY_SNAPSHOT;
  }
  return loadMainSnapshot(executor, projectId, revision.seq);
}
/** 02 §2.1.2：轮次行 `base_revision_internal` 是主干 seq 的十进制字符串。 */
const parseRoundBaseSeq = (raw: string | null): number | null => {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
};
interface BaseSnapshotInput {
  readonly projectId: string;
  readonly mrId: string;
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
}
// 02 §2.1.7 冲突面板展示基线口径：当前轮次轮次基线优先，缺失/为空时回落 approved_base_token。
async function loadBaseSnapshot(
  executor: Executor,
  input: BaseSnapshotInput,
): Promise<ContentSnapshot> {
  const round = await getMrRound(executor, {
    mrId: input.mrId,
    roundNumber: input.roundNumber,
  });
  const roundSeq = parseRoundBaseSeq(round?.baseRevisionInternal ?? null);
  if (roundSeq !== null) {
    return loadMainSnapshot(executor, input.projectId, roundSeq);
  }
  return loadApprovedBaseSnapshot(executor, input.projectId, input.approvedBaseToken);
}
async function loadHeadSnapshot(
  executor: Executor,
  projectId: string,
  branchId: string,
): Promise<ContentSnapshot> {
  const commitId = await getBranchHeadCommitId(executor, branchId);
  if (commitId === null) {
    return EMPTY_SNAPSHOT;
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: BRANCH_COMMIT_SOURCE,
    sourceId: commitId,
  });
  return { entries: rows.map(toEntry) };
}
interface SnapshotTripleInput extends BaseSnapshotInput {
  readonly currentSeq: number;
  readonly branchId: string;
}
async function loadSnapshotTriple(
  executor: Executor,
  input: SnapshotTripleInput,
): Promise<SnapshotTriple> {
  const [base, current, head] = await Promise.all([
    loadBaseSnapshot(executor, input),
    loadMainSnapshot(executor, input.projectId, input.currentSeq),
    loadHeadSnapshot(executor, input.projectId, input.branchId),
  ]);
  return { base, current, head };
}
const formatUtcDate = (date: Date): string => date.toISOString().slice(0, 10);
async function loadMergedSourceMap(
  executor: Executor,
  projectId: string,
): Promise<Map<number, string>> {
  const rows = await executor
    .select({ id: mergeRequests.id, mergeSnapshot: mergeRequests.mergeSnapshot })
    .from(mergeRequests)
    .where(and(eq(mergeRequests.projectId, projectId), eq(mergeRequests.status, MERGED)))
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
  const sources = new Map<number, string>();
  for (const row of rows) {
    const snapshot = toMergeSnapshot(row.mergeSnapshot);
    if (snapshot !== null && !sources.has(snapshot.mainRevisionSeq)) {
      sources.set(snapshot.mainRevisionSeq, row.id);
    }
  }
  return sources;
}
async function loadOwnerMainHistory(
  executor: Executor,
  projectId: string,
): Promise<OwnerMainHistoryEntry[]> {
  const [revisions, sources] = await Promise.all([
    executor
      .select({
        seq: mainRevisions.seq,
        versionNo: mainRevisions.versionNo,
        createdAt: mainRevisions.createdAt,
      })
      .from(mainRevisions)
      .where(eq(mainRevisions.projectId, projectId))
      .orderBy(asc(mainRevisions.seq)),
    loadMergedSourceMap(executor, projectId),
  ]);
  return revisions.map((revision) => ({
    version_no: revision.versionNo,
    date_utc: formatUtcDate(revision.createdAt),
    source_mr_id: sources.get(revision.seq) ?? null,
  }));
}
async function loadAuthorMainHistory(
  executor: Executor,
  projectId: string,
): Promise<AuthorMainHistoryEntry[]> {
  const revisions = await executor
    .select({ versionNo: mainRevisions.versionNo, createdAt: mainRevisions.createdAt })
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId))
    .orderBy(asc(mainRevisions.seq));
  return revisions.map((revision) => ({
    version_no: revision.versionNo,
    date_utc: formatUtcDate(revision.createdAt),
  }));
}
async function loadProjectAndMr(
  executor: Executor,
  projectId: string,
  mrId: string,
): Promise<{ readonly project: ProjectReadModel; readonly mr: MrReadModel }> {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const mr = await loadMrById(executor, mrId);
  // 01 §1：项目内查询必须带 project_id，跨项目 ID 一律按不存在处理。
  if (mr === null || mr.row.projectId !== projectId) {
    throw notVisible();
  }
  return { project, mr };
}
function authorizeOwnerPanel(
  project: ProjectReadModel,
  mr: MrReadModel,
  actorId: string | null,
): void {
  const actor = actorOf(actorId);
  if (conflictPanelScope(project.snapshot, actor).kind !== "all") {
    throw notVisible();
  }
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor,
    resource: "conflict_panel",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  if (decision.projection !== "full" || !decision.identities.includes("owner")) {
    throw notVisible();
  }
}
function authorizeAuthorPanel(
  project: ProjectReadModel,
  mr: MrReadModel,
  actorId: string | null,
): void {
  if (actorId === null || mr.snapshot.authorId !== actorId) {
    throw notVisible();
  }
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "conflict_panel",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
}
function requireConflicted(mr: MrReadModel): void {
  // 03 §2：只有 approved_conflicted 有冲突面板入口，其他状态按资源不存在处理。
  if (mr.snapshot.status !== APPROVED_CONFLICTED) {
    throw notVisible();
  }
}
const tripleInputOf = (project: ProjectReadModel, mr: MrReadModel): SnapshotTripleInput => ({
  projectId: project.snapshot.projectId,
  mrId: mr.snapshot.id,
  roundNumber: mr.snapshot.roundNumber,
  currentSeq: project.snapshot.mainRevisionSeq,
  approvedBaseToken: mr.snapshot.approvedBaseToken,
  branchId: mr.snapshot.branchId,
});
export async function getConflictPanelForOwner(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<OwnerConflictPanel> {
  const executor = resolveExecutor(deps);
  const { project, mr } = await loadProjectAndMr(executor, projectId, mrId);
  authorizeOwnerPanel(project, mr, actorId);
  requireConflicted(mr);
  const [triple, mainHistory] = await Promise.all([
    loadSnapshotTriple(executor, tripleInputOf(project, mr)),
    loadOwnerMainHistory(executor, projectId),
  ]);
  // 02 §9 未定义的竞争/队列/归属规则按最小实现返回空值，已在交付说明登记为文档待定。
  return projectOwnerConflictPanel({
    triple,
    mainHistory,
    competing_mr_ids: [],
    queue_position: null,
    other_conflicts: [],
    segment_owners: [],
  });
}
export async function getConflictPanelForAuthor(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<AuthorConflictPanel> {
  const executor = resolveExecutor(deps);
  const { project, mr } = await loadProjectAndMr(executor, projectId, mrId);
  authorizeAuthorPanel(project, mr, actorId);
  requireConflicted(mr);
  const [triple, mainHistory] = await Promise.all([
    loadSnapshotTriple(executor, tripleInputOf(project, mr)),
    loadAuthorMainHistory(executor, projectId),
  ]);
  return projectAuthorConflictPanel({ triple, mainHistory });
}
