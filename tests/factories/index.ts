/**
 * 领域层测试数据工厂（07 §10：统一工厂生成合法默认对象，用例只覆盖相关字段）。
 * 只造「合法默认值」，非法场景由用例显式改写。
 */
import type { MrStatus, ProjectRole } from "@contracts/enums";

import { Role, Status, actorOf, computeContentHash } from "@server/domain";
import type {
  Actor,
  BranchSnapshot,
  CommentContext,
  ConflictProbe,
  ContentSnapshot,
  MainRevisionSummary,
  MergeSnapshot,
  MergeInput,
  MrSnapshot,
  ParagraphSnapshotEntry,
  ProjectMember,
  ProjectSnapshot,
  TransitionInput,
  TransitionParams,
} from "@server/domain";

export const NOW = "2026-12-15T00:00:00.000Z";
export const LATER = "2026-12-15T01:00:00.000Z";

let sequence = 0;

/** 唯一前缀，避免跨用例固定 ID（07 §10 数据隔离）。 */
export const uniqueId = (prefix: string): string => {
  sequence += 1;
  return `${prefix}-${sequence}`;
};

export interface MemberOptions {
  readonly userId: string;
  readonly roles?: readonly ProjectRole[];
  readonly joinedAt?: string;
}

export const makeMember = (options: MemberOptions): ProjectMember => ({
  userId: options.userId,
  roles: options.roles ?? [Role.Author],
  joinedAt: options.joinedAt ?? NOW,
});

export interface ProjectOptions {
  readonly projectId?: string;
  readonly slug?: string;
  readonly archived?: boolean;
  readonly members?: readonly ProjectMember[];
  readonly mainRevisionSeq?: number;
  readonly mainRevisionToken?: string;
}

/** 默认三人项目：主编 owner，作者 author，审稿人 reviewer。 */
export const makeProject = (options: ProjectOptions = {}): ProjectSnapshot => ({
  projectId: options.projectId ?? uniqueId("project"),
  slug: options.slug ?? uniqueId("slug"),
  archived: options.archived ?? false,
  members: options.members ?? [
    makeMember({ userId: "u-owner", roles: [Role.Owner] }),
    makeMember({ userId: "u-author", roles: [Role.Author] }),
    makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
  ],
  mainRevisionSeq: options.mainRevisionSeq ?? 1,
  mainRevisionToken: options.mainRevisionToken ?? "main-token-1",
});

export const makeSingleMemberProject = (
  options: ProjectOptions & { readonly userId?: string } = {},
): ProjectSnapshot =>
  makeProject({
    ...options,
    members: [makeMember({ userId: options.userId ?? "u-solo", roles: [Role.Owner] })],
  });

export const makeMain = (options: Partial<MainRevisionSummary> = {}): MainRevisionSummary => ({
  seq: options.seq ?? 1,
  token: options.token ?? "main-token-1",
  versionNo: options.versionNo ?? 1,
});

export interface MrOptions {
  readonly id?: string;
  readonly project?: ProjectSnapshot;
  readonly projectId?: string;
  readonly authorId?: string;
  readonly assigneeId?: string | null;
  readonly collaboratorIds?: readonly string[];
  readonly branchId?: string;
  readonly branchOwnerId?: string;
  readonly branchAbandoned?: boolean;
  readonly status?: MrStatus;
  readonly roundNumber?: number;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
  readonly closeReason?: MrSnapshot["closeReason"];
  readonly mergeSnapshot?: MergeSnapshot | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export const makeMr = (options: MrOptions = {}): MrSnapshot => ({
  id: options.id ?? uniqueId("mr"),
  projectId: options.projectId ?? options.project?.projectId ?? "project-1",
  authorId: options.authorId ?? "u-author",
  assigneeId: options.assigneeId === undefined ? null : options.assigneeId,
  collaboratorIds: options.collaboratorIds ?? [],
  branchId: options.branchId ?? uniqueId("branch"),
  branchOwnerId: options.branchOwnerId ?? options.authorId ?? "u-author",
  branchAbandoned: options.branchAbandoned ?? false,
  status: options.status ?? Status.PendingAssignment,
  roundNumber: options.roundNumber ?? 1,
  approvedBaseToken: options.approvedBaseToken === undefined ? null : options.approvedBaseToken,
  wasSelfReview: options.wasSelfReview ?? false,
  closeReason: options.closeReason ?? null,
  mergeSnapshot: options.mergeSnapshot === undefined ? null : options.mergeSnapshot,
  createdAt: options.createdAt ?? NOW,
  updatedAt: options.updatedAt ?? NOW,
});

export const makeInReviewMr = (options: MrOptions = {}): MrSnapshot =>
  makeMr({
    status: Status.InReviewAwaitingReviewer,
    assigneeId: "u-reviewer",
    ...options,
  });

export const makeApprovedMr = (options: MrOptions = {}): MrSnapshot =>
  makeMr({
    status: Status.ApprovedPendingMerge,
    assigneeId: "u-reviewer",
    approvedBaseToken: "main-token-1",
    ...options,
  });

export const makeBranch = (options: Partial<BranchSnapshot> = {}): BranchSnapshot => ({
  id: options.id ?? uniqueId("branch"),
  projectId: options.projectId ?? "project-1",
  ownerId: options.ownerId ?? "u-author",
  abandoned: options.abandoned ?? false,
  headCommitSeq: options.headCommitSeq ?? 1,
});

export interface ConflictOptions {
  readonly baseToken?: string;
  readonly mainToken?: string;
  readonly mainChangedParagraphIds?: readonly string[];
  readonly branchChangedParagraphIds?: readonly string[];
}

export const makeConflict = (options: ConflictOptions = {}): ConflictProbe => ({
  baseToken: options.baseToken ?? "main-token-1",
  mainToken: options.mainToken ?? "main-token-2",
  mainChangedParagraphIds: options.mainChangedParagraphIds ?? [],
  branchChangedParagraphIds: options.branchChangedParagraphIds ?? [],
});

export const makeComment = (options: Partial<CommentContext> = {}): CommentContext => ({
  commentId: options.commentId ?? uniqueId("comment"),
  mrId: options.mrId ?? "mr-1",
  paragraphId: options.paragraphId ?? null,
  threadId: options.threadId ?? null,
  authorId: options.authorId ?? "u-author",
  roundNumber: options.roundNumber ?? 1,
});

export const ownerActor = (): Actor => actorOf("u-owner");
export const authorActor = (): Actor => actorOf("u-author");
export const reviewerActor = (): Actor => actorOf("u-reviewer");
export const outsiderActor = (): Actor => actorOf("u-outsider");
export const anonymousActor = (): Actor => actorOf(null);

export interface TransitionOptions {
  readonly project?: ProjectSnapshot;
  readonly mr?: MrSnapshot | null;
  readonly actor?: Actor;
  readonly now?: string;
  readonly main?: MainRevisionSummary;
  readonly conflict?: ConflictProbe | null;
  readonly openMrs?: readonly MrSnapshot[];
  readonly params?: TransitionParams;
}

export const makeTransitionInput = (options: TransitionOptions = {}): TransitionInput => ({
  project: options.project ?? makeProject(),
  mr: options.mr ?? null,
  actor: options.actor ?? ownerActor(),
  now: options.now ?? NOW,
  main: options.main ?? makeMain(),
  conflict: options.conflict ?? null,
  openMrs: options.openMrs ?? [],
  params: options.params ?? {},
});

export interface MergeOptions {
  readonly project?: ProjectSnapshot;
  readonly mr?: MrSnapshot;
  readonly actor?: Actor;
  readonly now?: string;
  readonly expectedMainRevisionToken?: string | null;
  readonly clientRequestId?: string;
  readonly main?: MainRevisionSummary;
  readonly conflict?: ConflictProbe;
  readonly nextMainRevisionToken?: string;
  readonly replay?: MergeInput["replay"];
  readonly attempt?: number;
  readonly conditionalUpdateAffectedRows?: number | null;
}

export const makeMergeInput = (options: MergeOptions = {}): MergeInput => ({
  project: options.project ?? makeProject(),
  mr: options.mr ?? makeApprovedMr(),
  actor: options.actor ?? ownerActor(),
  now: options.now ?? NOW,
  expectedMainRevisionToken:
    options.expectedMainRevisionToken === undefined
      ? "main-token-1"
      : options.expectedMainRevisionToken,
  clientRequestId: options.clientRequestId ?? uniqueId("client-request"),
  main: options.main ?? makeMain(),
  conflict: options.conflict ?? makeConflict(),
  nextMainRevisionToken: options.nextMainRevisionToken ?? "main-token-2",
  replay: options.replay ?? null,
  attempt: options.attempt ?? 0,
  conditionalUpdateAffectedRows:
    options.conditionalUpdateAffectedRows === undefined
      ? null
      : options.conditionalUpdateAffectedRows,
});

export interface ContentParagraphOptions {
  readonly paragraphId: string;
  readonly content?: string;
  readonly isTombstone?: boolean;
  /** 默认按 `content` 现算；仅非法用例需要覆盖。 */
  readonly contentHash?: string;
}

/** 02 §2.1.1：构造一行内容版本；tombstone 的默认正文为空串。 */
export const makeContentParagraph = (
  options: ContentParagraphOptions,
  position: number,
): ParagraphSnapshotEntry => {
  const content = options.content ?? "";
  return {
    paragraphId: options.paragraphId,
    position,
    content,
    contentHash: options.contentHash ?? computeContentHash(content),
    isTombstone: options.isTombstone ?? false,
  };
};

/** 02 §2.1.4：按数组顺序赋 `position`，默认从 0 连续。 */
export const makeContentSnapshot = (
  paragraphs: readonly ContentParagraphOptions[] = [],
): ContentSnapshot => ({
  entries: paragraphs.map((paragraph, index) => makeContentParagraph(paragraph, index)),
});
