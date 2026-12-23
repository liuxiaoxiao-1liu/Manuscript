/**
 * 01 §6 五条不变量的可执行校验。测试与自检都用它，不在别处重写判定。
 *
 * 规则来源：01 §6、05 §6（每条不变量的验证方式）。
 */
import { TRANSITION_ID } from "@contracts/enums";

import type { TransitionInput, TransitionKey } from "./transition-kernel";
import { evaluateTransition } from "./transitions";
import {
  ErrorCodes,
  Role,
  Status,
  effectiveRoles,
  isActiveMember,
  isTerminalStatus,
  memberCount,
  soleMemberId,
} from "./types";
import type { InvariantViolation, MrSnapshot, ProjectSnapshot } from "./types";
import { decideResourceAccess } from "./visibility";

/** 不变量 1：`in_review_awaiting_reviewer` 必存在且仅存在一名有效被指派审稿人。 */
export const checkAssigneePresence = (
  project: ProjectSnapshot,
  mrs: readonly MrSnapshot[],
): readonly InvariantViolation[] =>
  mrs
    .filter((mr) => mr.status === Status.InReviewAwaitingReviewer)
    .flatMap((mr) => {
      if (mr.assigneeId === null) {
        return [{ invariant: 1 as const, mrId: mr.id, detail: "待我审但 assignee_id 为空" }];
      }
      if (!isActiveMember(project, mr.assigneeId)) {
        return [
          {
            invariant: 1 as const,
            mrId: mr.id,
            detail: `待我审但 assignee ${mr.assigneeId} 不是有效成员`,
          },
        ];
      }
      return [];
    });

/** 不变量 2：非终态 MR 的 `approved_self` 当且仅当单人项目且发起人为唯一成员，且至多一条。 */
export const checkSelfReviewEligibility = (
  project: ProjectSnapshot,
  mrs: readonly MrSnapshot[],
): readonly InvariantViolation[] => {
  const violations: InvariantViolation[] = [];
  const single = memberCount(project) === 1 ? soleMemberId(project) : null;
  const open = mrs.filter((mr) => !isTerminalStatus(mr.status));
  let approvedSelfCount = 0;

  for (const mr of open) {
    const expected = single !== null && mr.authorId === single;
    const actual = mr.status === Status.ApprovedSelf;
    if (actual) {
      approvedSelfCount += 1;
    }
    if (expected !== actual) {
      violations.push({
        invariant: 2,
        mrId: mr.id,
        detail: expected
          ? "单人项目且发起人为唯一成员，但未进入 approved_self"
          : "不满足自审资格却处于 approved_self",
      });
    }
  }

  if (approvedSelfCount > 1) {
    violations.push({
      invariant: 2,
      mrId: null,
      detail: `同一时刻存在 ${approvedSelfCount} 条 approved_self`,
    });
  }
  return violations;
};

/** 不变量 4：被指派审稿人 ≠ 发起人，且不属于 collaborator_ids。 */
export const checkAssigneeDistinct = (mrs: readonly MrSnapshot[]): readonly InvariantViolation[] =>
  mrs.flatMap((mr) => {
    if (mr.assigneeId === null) {
      return [];
    }
    if (mr.assigneeId === mr.authorId) {
      return [{ invariant: 4 as const, mrId: mr.id, detail: "assignee 与发起人相同" }];
    }
    if (mr.collaboratorIds.includes(mr.assigneeId)) {
      return [{ invariant: 4 as const, mrId: mr.id, detail: "assignee 出现在 collaborator_ids" }];
    }
    return [];
  });

/**
 * 不变量 3：`merged` 与 `closed` 无出边。
 * 对终态 MR 穷举所有 MR 级转移，任何「允许」都是违规；N2 是重放读语义，单独排除。
 */
const NON_MR_SCOPED_TRANSITIONS: readonly TransitionKey[] = ["T1", "T2", "T20", "N2"];

const MR_SCOPED_TRANSITIONS: readonly TransitionKey[] = [
  ...TRANSITION_ID.filter((key) => !NON_MR_SCOPED_TRANSITIONS.includes(key)),
  "N1",
];

export const terminalOutboundViolations = (input: TransitionInput): readonly TransitionKey[] =>
  MR_SCOPED_TRANSITIONS.filter((key) => evaluateTransition(key, input).allowed);

/**
 * 不变量 5：已解派审稿人、已移出协作者对该 MR 立即 404；
 * 若其同时仍是发起人、assignee 或主编，则按对应关系保留可见性。
 */
export const checkDisplacedVisibility = (
  project: ProjectSnapshot,
  mr: MrSnapshot,
  displacedUserIds: readonly string[],
): readonly InvariantViolation[] =>
  displacedUserIds.flatMap((userId) => {
    const decision = decideResourceAccess({
      project,
      actor: { userId },
      resource: "mr_detail",
      mr,
    });
    const stillRelated =
      mr.authorId === userId ||
      mr.assigneeId === userId ||
      effectiveRoles(project, userId).includes(Role.Owner);
    if (stillRelated) {
      return decision.visible
        ? []
        : [
            {
              invariant: 5 as const,
              mrId: mr.id,
              detail: `仍是关联方却不可见：${userId}`,
            },
          ];
    }
    return decision.visible
      ? [
          {
            invariant: 5 as const,
            mrId: mr.id,
            detail: `已失去关系却仍可见：${userId}（应返回 ${ErrorCodes.NotFound}）`,
          },
        ]
      : [];
  });

export const checkInvariants = (
  project: ProjectSnapshot,
  mrs: readonly MrSnapshot[],
): readonly InvariantViolation[] => [
  ...checkAssigneePresence(project, mrs),
  ...checkSelfReviewEligibility(project, mrs),
  ...checkAssigneeDistinct(mrs),
];
