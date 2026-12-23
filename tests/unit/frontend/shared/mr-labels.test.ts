import { describe, expect, it } from "vitest";

import { closeReasonLabel, eventTypeLabel, mrStatusLabel } from "../../../../app/shared/mr/labels";
import { EVENT_TYPE, type CloseReason, type EventType, type MrStatus } from "@contracts/enums";
import type { ViewerRelation } from "../../../../app/shared/api/types";

/** 04-uiux §3.1 状态条文案表：8 状态 × 主编 / 发起人 / 审稿人。 */
const STATUS_CASES: ReadonlyArray<readonly [MrStatus, ViewerRelation, string]> = [
  ["pending_assignment", "owner", "待指派"],
  ["pending_assignment", "author", "待审（未指派审稿人）"],
  ["in_review_awaiting_reviewer", "owner", "审稿中"],
  ["in_review_awaiting_reviewer", "author", "待审"],
  ["in_review_awaiting_reviewer", "assignee", "待我审"],
  ["in_review_awaiting_author", "owner", "审稿中"],
  ["in_review_awaiting_author", "author", "待我修改"],
  ["in_review_awaiting_author", "assignee", "等待作者"],
  ["approved_pending_merge", "owner", "待合并"],
  ["approved_pending_merge", "author", "等待合并"],
  ["approved_pending_merge", "assignee", "已通过·待合并"],
  ["approved_conflicted", "owner", "有冲突"],
  ["approved_conflicted", "author", "待我解冲突"],
  ["approved_conflicted", "assignee", "已通过·冲突待解"],
  ["approved_self", "owner", "自审待合并"],
  ["approved_self", "author", "自审待合并"],
  ["merged", "owner", "已合并"],
  ["merged", "author", "已合并"],
  ["merged", "assignee", "已通过·已合入"],
];

const EVENT_CASES: ReadonlyArray<readonly [EventType, string]> = [
  ["mr_created", "有新的合并请求待指派"],
  ["reviewer_assigned", "你被指派审阅一个合并请求"],
  ["assignment_rejected", "审稿人拒绝了指派"],
  ["changes_requested", "你的合并请求被要求修改"],
  ["resubmitted", "合并请求已重新提交"],
  ["approved", "合并请求已通过，待你合并"],
  ["conflict_detected", "合并请求出现冲突"],
  ["merged", "合并请求已合并"],
  ["closed_by_owner", "合并请求已被主编关闭"],
  ["withdrawn_by_author", "合并请求已被发起人撤回"],
  ["closed_by_system", "合并请求因成员变更被系统关闭"],
  ["invitation_sent", "你收到一个项目邀请"],
  ["invitation_accepted", "邀请已被接受"],
  ["member_removed", "你已被移出项目"],
  ["ownership_transferred", "项目主编已变更"],
  ["collaborator_added", "你被加入一个合并请求的协作"],
  ["collaborator_removed", "你已被移出该合并请求的协作"],
];

const CLOSE_REASON_CASES: ReadonlyArray<readonly [CloseReason, string]> = [
  ["owner_closed", "主编关闭"],
  ["author_withdrawn", "作者撤回"],
  ["system_closed", "系统关闭"],
  [null, "未关闭"],
];

describe("mrStatusLabel 04 §3.1 状态条文案", () => {
  it.each(STATUS_CASES)("%s × %s 显示「%s」", (status, relation, expected) => {
    expect(mrStatusLabel(status, relation)).toBe(expected);
  });

  it("审稿人看不到待指派的状态条，回退到 01 §4 展示名", () => {
    expect(mrStatusLabel("pending_assignment", "assignee")).toBe("待指派");
  });

  it("协作者与读者没有专属措辞，回退到 01 §4 展示名", () => {
    expect(mrStatusLabel("approved_conflicted", "collaborator")).toBe("已通过·有冲突");
    expect(mrStatusLabel("in_review_awaiting_author", "reader")).toBe("审稿中·待我修改");
    expect(mrStatusLabel("merged")).toBe("已合并");
  });

  it("待我修改带轮次后缀", () => {
    expect(mrStatusLabel("in_review_awaiting_author", "author", { roundNumber: 3 })).toBe(
      "待我修改（第 3 轮）",
    );
    expect(mrStatusLabel("in_review_awaiting_author", "author")).toBe("待我修改");
  });

  it("关闭态按 close_reason 显示，缺原因时用 01 §4 展示名", () => {
    expect(mrStatusLabel("closed", "owner", { closeReason: "owner_closed" })).toBe("主编关闭");
    expect(mrStatusLabel("closed", "author", { closeReason: "author_withdrawn" })).toBe("作者撤回");
    expect(mrStatusLabel("closed", "assignee", { closeReason: "system_closed" })).toBe("系统关闭");
    expect(mrStatusLabel("closed", "owner")).toBe("已关闭");
  });
});

describe("closeReasonLabel 01 §4 关闭来源", () => {
  it.each(CLOSE_REASON_CASES)("%s 显示「%s」", (reason, expected) => {
    expect(closeReasonLabel(reason)).toBe(expected);
  });
});

describe("eventTypeLabel 03 §7 通知文案", () => {
  it.each(EVENT_CASES)("%s 显示「%s」", (event, expected) => {
    expect(eventTypeLabel(event)).toBe(expected);
  });

  it("17 个事件类型全部有文案，且不重复", () => {
    const labels = EVENT_TYPE.map((event) => eventTypeLabel(event));
    expect(labels).toHaveLength(17);
    expect(new Set(labels).size).toBe(17);
    expect(labels.every((label) => label.length > 0)).toBe(true);
  });
});
