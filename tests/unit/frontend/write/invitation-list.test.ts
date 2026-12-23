import { describe, expect, it } from "vitest";

import {
  toReceivedInvitationRowView,
  toReceivedInvitationRowViews,
  toSentInvitationRowView,
  toSentInvitationRowViews,
} from "../../../../app/features/write/invitation-list";
import type { ReceivedInvitation, SentInvitation } from "../../../../app/shared/api/types";

const received = (overrides: Partial<ReceivedInvitation> = {}): ReceivedInvitation => ({
  invitation_id: "inv-1",
  project_id: "proj-1",
  project_slug: "novel/demo",
  project_name: "演示项目",
  role: "AUTHOR",
  expires_at: "2026-12-16T08:30:00.000Z",
  created_at: "2026-12-15T09:00:00.000Z",
  ...overrides,
});

const sent = (overrides: Partial<SentInvitation> = {}): SentInvitation => ({
  invitation_id: "inv-2",
  role: "REVIEWER",
  normalized_value: "reader@example.com",
  expires_at: "2026-12-16T08:30:00.000Z",
  created_at: "2026-12-15T09:00:00.000Z",
  ...overrides,
});

describe("收到的邀请列表映射", () => {
  it("项目名、slug、角色与时间按字段同名映射并格式化为 UTC", () => {
    expect(toReceivedInvitationRowView(received())).toEqual({
      invitationId: "inv-1",
      projectName: "演示项目",
      projectSlug: "novel/demo",
      projectHref: "/projects/novel%2Fdemo",
      roleText: "作者",
      expiresAt: "2026-12-16 08:30",
      createdAt: "2026-12-15 09:00",
    });
  });

  it("只输出白名单视图字段，即使输入夹带 token 也不透出", () => {
    const withToken = { ...received(), token: "secret-token" } as ReceivedInvitation;
    const view = toReceivedInvitationRowView(withToken);
    expect(Object.keys(view).sort()).toEqual([
      "createdAt",
      "expiresAt",
      "invitationId",
      "projectHref",
      "projectName",
      "projectSlug",
      "roleText",
    ]);
    expect(JSON.stringify(view)).not.toContain("secret-token");
    expect(JSON.stringify(view)).not.toContain("token");
  });

  it("批量映射保持输入顺序", () => {
    const views = toReceivedInvitationRowViews([
      received({ invitation_id: "a" }),
      received({ invitation_id: "b", role: "REVIEWER" }),
    ]);
    expect(views.map((view) => view.invitationId)).toEqual(["a", "b"]);
    expect(views.map((view) => view.roleText)).toEqual(["作者", "审稿人"]);
  });
});

describe("成员页发出的邀请列表映射", () => {
  it("角色、被邀请人归一化标识与时间按字段同名映射", () => {
    expect(toSentInvitationRowView(sent())).toEqual({
      invitationId: "inv-2",
      roleText: "审稿人",
      invitee: "reader@example.com",
      expiresAt: "2026-12-16 08:30",
      createdAt: "2026-12-15 09:00",
    });
  });

  it("不输出邀请令牌相关字段", () => {
    const withToken = { ...sent(), token: "secret-token" } as SentInvitation;
    const view = toSentInvitationRowView(withToken);
    expect(Object.keys(view).sort()).toEqual([
      "createdAt",
      "expiresAt",
      "invitationId",
      "invitee",
      "roleText",
    ]);
    expect(JSON.stringify(view)).not.toContain("token");
  });

  it("批量映射保留每条邀请的标识与顺序", () => {
    const views = toSentInvitationRowViews([
      sent({ invitation_id: "x" }),
      sent({ invitation_id: "y", role: "AUTHOR", normalized_value: "a@b.c" }),
    ]);
    expect(views.map((view) => view.invitationId)).toEqual(["x", "y"]);
    expect(views.map((view) => view.invitee)).toEqual(["reader@example.com", "a@b.c"]);
  });
});
