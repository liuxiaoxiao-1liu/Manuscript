/**
 * 通知集成测试的固定通知集（02 §6 全表覆盖的一部分）。
 *
 * 每个用例文件各自造一次，覆盖五类判定的正反两侧：
 * 终态 MR、指派已变、通过已作废、邀请已过期、协作关系解除、成员关系解除。
 */
import { projectMembers } from "@db/schema";
import { type Database, REVIEWER_ROLE } from "@server/repositories";

import {
  atSeconds,
  EVENT_APPROVED,
  EVENT_CHANGES_REQUESTED,
  EVENT_COLLABORATOR_ADDED,
  EVENT_COLLABORATOR_REMOVED,
  EVENT_INVITATION_SENT,
  EVENT_MEMBER_REMOVED,
  EVENT_MERGED,
  EVENT_MR_CREATED,
  EVENT_REVIEWER_ASSIGNED,
  seedInvitation,
  seedNotificationRows,
  type NotificationSeed,
  type ScenarioIds,
} from "./read-fixtures";

export const MERGE_REQUEST_RESOURCE = "merge_request";
export const INVITATION_RESOURCE = "invitation";
export const PROJECT_RESOURCE = "project";

/** 通知列表的「当前时刻」：晚于全部通知投递时间，且早于有效邀请的过期时间。 */
export const NOTIFICATION_NOW = atSeconds(200);

export async function seedNotificationSet(
  db: Database,
  scenario: ScenarioIds,
  prefix: string,
): Promise<void> {
  const validInvitationId = await seedInvitation(db, {
    id: `${prefix}-inv-valid`,
    projectId: scenario.projectId,
    expiresAt: atSeconds(300),
  });
  const expiredInvitationId = await seedInvitation(db, {
    id: `${prefix}-inv-expired`,
    projectId: scenario.projectId,
    expiresAt: atSeconds(199),
  });

  const rows: NotificationSeed[] = [
    {
      id: `${prefix}-n-mr-created-open`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MR_CREATED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrPending,
      occurredAt: atSeconds(100),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-mr-created-terminal`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MR_CREATED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrClosed,
      occurredAt: atSeconds(101),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-merged-permanent`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MERGED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrMerged,
      occurredAt: atSeconds(102),
      read: true,
      permanent: true,
    },
    {
      id: `${prefix}-n-changes-requested`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_CHANGES_REQUESTED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrPending,
      occurredAt: atSeconds(103),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-assigned-to-other`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_REVIEWER_ASSIGNED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrInReview,
      occurredAt: atSeconds(104),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-approved-voided`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_APPROVED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrInReview,
      occurredAt: atSeconds(105),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-collaboration-removed`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_COLLABORATOR_REMOVED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrApproved,
      occurredAt: atSeconds(106),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-invitation-valid`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_INVITATION_SENT,
      resourceType: INVITATION_RESOURCE,
      resourceId: validInvitationId,
      occurredAt: atSeconds(107),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-approved-closed`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_APPROVED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrClosed,
      occurredAt: atSeconds(114),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-invitation-expired`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_INVITATION_SENT,
      resourceType: INVITATION_RESOURCE,
      resourceId: expiredInvitationId,
      occurredAt: atSeconds(108),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-account-removed`,
      userId: scenario.removedId,
      projectId: null,
      eventType: EVENT_MEMBER_REMOVED,
      resourceType: PROJECT_RESOURCE,
      resourceId: scenario.projectId,
      occurredAt: atSeconds(109),
      read: false,
      permanent: true,
    },
    {
      id: `${prefix}-n-project-after-removal`,
      userId: scenario.removedId,
      projectId: scenario.projectId,
      eventType: EVENT_CHANGES_REQUESTED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrPending,
      occurredAt: atSeconds(110),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-assigned-to-reviewer`,
      userId: scenario.reviewerId,
      projectId: scenario.projectId,
      eventType: EVENT_REVIEWER_ASSIGNED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrInReview,
      occurredAt: atSeconds(111),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-collaboration-active`,
      userId: scenario.collaboratorId,
      projectId: scenario.projectId,
      eventType: EVENT_COLLABORATOR_ADDED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrInReview,
      occurredAt: atSeconds(112),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-collaboration-stale`,
      userId: scenario.collaboratorId,
      projectId: scenario.projectId,
      eventType: EVENT_COLLABORATOR_ADDED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrApproved,
      occurredAt: atSeconds(113),
      read: false,
      permanent: false,
    },
  ];

  await seedNotificationRows(db, rows);
}

/**
 * 01 §5.2 + 02 §10：移除后重新加入的项目成员，历史项目类通知仍隐藏。
 * 以新增角色行模拟重新加入（唯一索引 (project_id, user_id, role) 不允许同角色双行），
 * 原解除行的 removed_at 保留为历史解除时刻。
 */
export async function seedRejoinedMember(
  db: Database,
  scenario: ScenarioIds,
  prefix: string,
): Promise<void> {
  await db.insert(projectMembers).values({
    projectId: scenario.projectId,
    userId: scenario.removedId,
    role: REVIEWER_ROLE,
    joinedAt: atSeconds(30),
    removedAt: null,
  });
  await seedNotificationRows(db, [
    {
      id: `${prefix}-n-rejoin-project-history`,
      userId: scenario.removedId,
      projectId: scenario.projectId,
      eventType: EVENT_MR_CREATED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrPending,
      occurredAt: atSeconds(10),
      read: false,
      permanent: false,
    },
    {
      id: `${prefix}-n-rejoin-account`,
      userId: scenario.removedId,
      projectId: null,
      eventType: EVENT_MEMBER_REMOVED,
      resourceType: PROJECT_RESOURCE,
      resourceId: scenario.projectId,
      occurredAt: atSeconds(30),
      read: false,
      permanent: true,
    },
  ]);
}

/** 各身份的期望可见集合（顺序为 `occurred_at` 倒序），供两个用例文件共用断言。 */
export const EXPECTED_AUTHOR_VISIBLE = [
  "n-approved-closed",
  "n-invitation-valid",
  "n-collaboration-removed",
  "n-changes-requested",
  "n-merged-permanent",
  "n-mr-created-open",
] as const;
