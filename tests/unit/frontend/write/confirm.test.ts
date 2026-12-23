import { describe, expect, it } from "vitest";

import {
  CONFIRM_LEAVE_PROJECT,
  CONFIRM_REMOVE_MEMBER,
  CONFIRM_REVOKE_INVITATION,
  CONFIRM_TRANSFER_OWNERSHIP,
} from "../../../../app/features/write/confirm";

describe("成员与邀请二次确认文案", () => {
  it("四条新文案均非空且彼此不同", () => {
    const messages = [
      CONFIRM_REMOVE_MEMBER,
      CONFIRM_TRANSFER_OWNERSHIP,
      CONFIRM_REVOKE_INVITATION,
      CONFIRM_LEAVE_PROJECT,
    ];
    for (const message of messages) {
      expect(message.length).toBeGreaterThan(0);
    }
    expect(new Set(messages).size).toBe(4);
  });

  it("关键动作的文案明确表达不可恢复或权限变化", () => {
    expect(CONFIRM_REMOVE_MEMBER).toContain("失去该项目的访问权限");
    expect(CONFIRM_TRANSFER_OWNERSHIP).toContain("不可撤销");
    expect(CONFIRM_REVOKE_INVITATION).toContain("立即失效");
    expect(CONFIRM_LEAVE_PROJECT).toContain("失去该项目的访问权限");
  });
});
