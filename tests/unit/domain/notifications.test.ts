import { describe, expect, it } from "vitest";

import { EVENT_TYPE } from "@contracts/enums";

import {
  ALLOWED_PAYLOAD_KEYS,
  Event,
  NOTIFICATION_SPECS,
  PERMANENT_EVENTS,
  buildNotificationPlans,
  filterVisibleNotifications,
  isNotificationInvalidated,
  isNotificationVisible,
  unreadCount,
  validateNotificationPayload,
} from "@server/domain";
import type { NotificationContext, NotificationRecord } from "@server/domain";

import { makeInReviewMr, makeProject, ownerActor } from "../../factories";

const project = makeProject();
const mr = makeInReviewMr({ project, collaboratorIds: ["u-author-2"] });

const context = (overrides: Partial<NotificationContext> = {}): NotificationContext => ({
  project,
  mr,
  actor: ownerActor(),
  inviteeId: "u-invitee",
  collaboratorId: "u-author-2",
  removedUserId: "u-author",
  previousAssigneeId: "u-reviewer",
  previousOwnerId: "u-owner",
  nextOwnerId: "u-author",
  ...overrides,
});

describe("02 §6 十七个事件的收件人", () => {
  it("规格表覆盖全部 event_type", () => {
    expect(Object.keys(NOTIFICATION_SPECS).sort()).toEqual([...EVENT_TYPE].sort());
    expect(Object.keys(NOTIFICATION_SPECS)).toHaveLength(17);
  });

  const CASES: readonly {
    readonly eventType: string;
    readonly recipients: readonly string[];
    readonly permanent: boolean;
    readonly aggregate: boolean;
  }[] = [
    { eventType: Event.MrCreated, recipients: ["u-owner"], permanent: false, aggregate: false },
    {
      eventType: Event.ReviewerAssigned,
      recipients: ["u-reviewer"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.AssignmentRejected,
      recipients: ["u-owner"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.ChangesRequested,
      recipients: ["u-author"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.Resubmitted,
      recipients: ["u-reviewer"],
      permanent: false,
      aggregate: false,
    },
    { eventType: Event.Approved, recipients: ["u-owner"], permanent: false, aggregate: false },
    {
      eventType: Event.ConflictDetected,
      recipients: ["u-author", "u-owner"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.Merged,
      recipients: ["u-author", "u-reviewer"],
      permanent: true,
      aggregate: false,
    },
    {
      eventType: Event.ClosedByOwner,
      recipients: ["u-author", "u-reviewer"],
      permanent: true,
      aggregate: false,
    },
    {
      eventType: Event.WithdrawnByAuthor,
      recipients: ["u-owner", "u-reviewer"],
      permanent: true,
      aggregate: false,
    },
    {
      eventType: Event.ClosedBySystem,
      recipients: ["u-owner"],
      permanent: true,
      aggregate: true,
    },
    {
      eventType: Event.InvitationSent,
      recipients: ["u-invitee"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.InvitationAccepted,
      recipients: ["u-owner"],
      permanent: true,
      aggregate: false,
    },
    {
      eventType: Event.OwnershipTransferred,
      recipients: ["u-author", "u-owner", "u-reviewer"],
      permanent: true,
      aggregate: false,
    },
    {
      eventType: Event.CollaboratorAdded,
      recipients: ["u-author-2"],
      permanent: false,
      aggregate: false,
    },
    {
      eventType: Event.CollaboratorRemoved,
      recipients: ["u-author-2"],
      permanent: false,
      aggregate: false,
    },
  ];

  for (const testCase of CASES) {
    it(`${testCase.eventType} → ${testCase.recipients.join(",")}`, () => {
      const plans = buildNotificationPlans(
        testCase.eventType as (typeof EVENT_TYPE)[number],
        context(),
      );
      expect(plans).toEqual([
        {
          eventType: testCase.eventType,
          audience: "project",
          recipientIds: testCase.recipients,
          permanent: testCase.permanent,
          aggregate: testCase.aggregate,
        },
      ]);
    });
  }

  it("member_removed 同时产生项目级聚合与账号级通知（02 §6）", () => {
    const plans = buildNotificationPlans(Event.MemberRemoved, context());
    expect(plans).toEqual([
      {
        eventType: Event.MemberRemoved,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: true,
        aggregate: true,
      },
      {
        eventType: Event.MemberRemoved,
        audience: "account",
        recipientIds: ["u-author"],
        permanent: true,
        aggregate: true,
      },
    ]);
  });

  it("收件人去重并按 userId 升序", () => {
    const duplicated = buildNotificationPlans(Event.OwnershipTransferred, context());
    expect(duplicated[0]?.recipientIds).toEqual(["u-author", "u-owner", "u-reviewer"]);
  });

  it("排除操作者后无收件人的计划被丢弃", () => {
    const plans = buildNotificationPlans(Event.MrCreated, context({ excludeUserIds: ["u-owner"] }));
    expect(plans).toEqual([]);
  });

  it("permanent 集合为契约列出的七个事件", () => {
    expect([...PERMANENT_EVENTS]).toEqual([
      Event.Merged,
      Event.ClosedByOwner,
      Event.WithdrawnByAuthor,
      Event.ClosedBySystem,
      Event.InvitationAccepted,
      Event.MemberRemoved,
      Event.OwnershipTransferred,
    ]);
  });
});

describe("02 §6 事件级失效谓词", () => {
  it("approved 被 T9 / T16 / T18 作废", () => {
    expect(
      isNotificationInvalidated(Event.Approved, { kind: "approval_voided", transition: "T9" }),
    ).toBe(true);
    expect(
      isNotificationInvalidated(Event.Approved, { kind: "approval_voided", transition: "T16" }),
    ).toBe(true);
    expect(
      isNotificationInvalidated(Event.Approved, { kind: "approval_voided", transition: "T18" }),
    ).toBe(true);
    expect(
      isNotificationInvalidated(Event.Approved, { kind: "approval_voided", transition: "T7" }),
    ).toBe(false);
  });

  it("reviewer_assigned 在撤销 / 改派 / 拒绝 / 审稿人被移除时失效", () => {
    expect(isNotificationInvalidated(Event.ReviewerAssigned, { kind: "assignment_revoked" })).toBe(
      true,
    );
  });

  it("conflict_detected 只在冲突解除或审稿人被移除时失效", () => {
    expect(isNotificationInvalidated(Event.ConflictDetected, { kind: "conflict_cleared" })).toBe(
      true,
    );
    expect(isNotificationInvalidated(Event.ConflictDetected, { kind: "assignee_removed" })).toBe(
      true,
    );
    expect(isNotificationInvalidated(Event.ConflictDetected, { kind: "mr_terminal" })).toBe(false);
  });

  it("邀请与协作者事件按各自触发失效", () => {
    expect(isNotificationInvalidated(Event.InvitationSent, { kind: "invitation_settled" })).toBe(
      true,
    );
    expect(
      isNotificationInvalidated(Event.CollaboratorAdded, { kind: "collaboration_removed" }),
    ).toBe(true);
    expect(
      isNotificationInvalidated(Event.CollaboratorRemoved, { kind: "collaboration_removed" }),
    ).toBe(true);
  });

  it("permanent 事件不参与失效重算（02 §6 硬约束）", () => {
    for (const eventType of PERMANENT_EVENTS) {
      expect(isNotificationInvalidated(eventType, { kind: "mr_terminal" })).toBe(false);
      expect(
        isNotificationInvalidated(eventType, { kind: "approval_voided", transition: "T9" }),
      ).toBe(false);
    }
  });
});

describe("成员关系解除后整体隐藏（01 §5.2 / 02 §10）", () => {
  const record = (
    id: string,
    occurredAt: string,
    read: boolean,
    projectId: string | null = project.projectId,
  ): NotificationRecord => ({
    id,
    userId: "u-author",
    projectId,
    eventType: Event.MrCreated,
    resourceType: "mr",
    resourceId: "mr-1",
    occurredAt,
    read,
    permanent: false,
  });

  const records: readonly NotificationRecord[] = [
    record("n-1", "2026-12-15T01:00:00.000Z", false),
    record("n-2", "2026-12-15T02:00:00.000Z", false),
    record("n-3", "2026-12-15T03:00:00.000Z", false, null),
  ];

  const REMOVED_AT = "2026-12-15T02:30:00.000Z";

  it("移除后项目类条目不可见，只剩账号级一条，unread_count 为 1", () => {
    const timeline = { userId: "u-author", active: false, removedAt: REMOVED_AT };
    expect(filterVisibleNotifications(records, timeline).map((item) => item.id)).toEqual(["n-3"]);
    expect(unreadCount(records, timeline)).toBe(1);
  });

  it("移除与重新加入：以解除时刻为界隐藏、账号级仍可见、未读只剩 1 条", () => {
    const removed = { userId: "u-author", active: false, removedAt: REMOVED_AT };
    const rejoined = { userId: "u-author", active: true, removedAt: REMOVED_AT };

    // 移除后：项目类隐藏，账号级仍可见。
    expect(isNotificationVisible(records[0] as NotificationRecord, removed)).toBe(false);
    expect(isNotificationVisible(records[2] as NotificationRecord, removed)).toBe(true);
    expect(unreadCount(records, removed)).toBe(1);

    // 重新加入后：解除前的项目类通知仍不可见（不恢复）。
    expect(filterVisibleNotifications(records, rejoined).map((item) => item.id)).toEqual(["n-3"]);
    expect(unreadCount(records, rejoined)).toBe(1);
  });

  it("解除时刻之后产生的项目类通知对新关系可见", () => {
    const rejoined = { userId: "u-author", active: true, removedAt: REMOVED_AT };
    const after = record("n-4", "2026-12-15T04:00:00.000Z", true);
    expect(isNotificationVisible(after, rejoined)).toBe(true);
  });

  it("解除时刻与通知时刻相同不算更早，保持可见（02 §10 用严格小于）", () => {
    const timeline = { userId: "u-author", active: true, removedAt: REMOVED_AT };
    const sameInstant = record("n-5", REMOVED_AT, true);
    expect(isNotificationVisible(sameInstant, timeline)).toBe(true);
  });

  it("其他用户的通知不可见", () => {
    const timeline = { userId: "u-owner", active: true, removedAt: null };
    expect(filterVisibleNotifications(records, timeline)).toEqual([]);
  });

  it("有效成员可读自己的项目类通知", () => {
    const timeline = { userId: "u-author", active: true, removedAt: null };
    expect(filterVisibleNotifications(records, timeline).map((item) => item.id)).toEqual([
      "n-1",
      "n-2",
      "n-3",
    ]);
    expect(isNotificationVisible(records[0] as NotificationRecord, timeline)).toBe(true);
  });
});

describe("02 §6 载荷禁含字段校验", () => {
  it("只含事件类型与不透明 ID 的载荷通过", () => {
    const payload = {
      event_type: Event.Merged,
      resource_type: "mr",
      resource_id: "mr-1",
      project_id: "project-1",
      mr_id: "mr-1",
      occurred_at: "2026-12-15T00:00:00.000Z",
    };
    expect(validateNotificationPayload(payload)).toEqual({
      ok: true,
      forbiddenPaths: [],
      unknownPaths: [],
    });
  });

  it("递归扫描命中标题、正文、成员姓名、项目名、分支名", () => {
    const payload = {
      event_type: Event.MrCreated,
      resource_id: "mr-1",
      meta: { title: "第一章", body: "内容", member_name: "张三" },
      project_name: "某个项目",
      branch_name: "main-draft",
    };
    const result = validateNotificationPayload(payload);
    expect(result.ok).toBe(false);
    expect([...result.forbiddenPaths].sort()).toEqual([
      "branch_name",
      "meta.body",
      "meta.member_name",
      "meta.title",
      "project_name",
    ]);
    expect(result.unknownPaths).toEqual(["branch_name", "meta", "project_name"]);
  });

  it("非对象载荷直接失败", () => {
    expect(validateNotificationPayload(null)).toEqual({
      ok: false,
      forbiddenPaths: [],
      unknownPaths: ["<not-an-object>"],
    });
  });

  it("白名单常量覆盖 02 §6 允许的键", () => {
    expect([...ALLOWED_PAYLOAD_KEYS]).toContain("event_type");
    expect([...ALLOWED_PAYLOAD_KEYS]).toContain("resource_id");
    expect([...ALLOWED_PAYLOAD_KEYS]).not.toContain("title");
  });
});
