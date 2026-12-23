import { describe, expect, it } from "vitest";
import { PROJECT_ROLE } from "@contracts/enums";
import {
  INVITATION_ROLE,
  MAX_INVITE_EXPIRES_IN_HOURS,
  createInvitationBodySchema,
  parseCreateInvitationBody,
} from "@server/api";
import { expectIssuePaths, expectOk, expectSingleIssue } from "./support/assertions";

const [OWNER, AUTHOR, REVIEWER, READER] = PROJECT_ROLE;

function validBody(): Record<string, unknown> {
  return {
    role: AUTHOR,
    identity_type: "email",
    normalized_value: "author@example.com",
    expires_in_hours: 72,
  };
}

describe("邀请创建载荷", () => {
  it("可邀请角色只有 AUTHOR / REVIEWER", () => {
    expect([...INVITATION_ROLE]).toEqual([AUTHOR, REVIEWER]);
    expect(expectOk(parseCreateInvitationBody(validBody()))).toEqual(validBody());
    expect(expectOk(parseCreateInvitationBody({ ...validBody(), role: REVIEWER })).role).toBe(
      REVIEWER,
    );
  });

  it("role=OWNER / READER 拒绝", () => {
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), role: OWNER }), ["role"]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), role: READER }), ["role"]);
  });

  it("role 缺省、小写或非字符串拒绝", () => {
    const withoutRole = validBody();
    delete withoutRole.role;
    expectIssuePaths(parseCreateInvitationBody(withoutRole), ["role"]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), role: "author" }), ["role"]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), role: 1 }), ["role"]);
  });

  it("role 拒绝消息里只出现允许值", () => {
    const issue = expectSingleIssue(
      parseCreateInvitationBody({ ...validBody(), role: OWNER }),
      "role",
    );
    expect(issue.message).toContain(AUTHOR);
    expect(issue.message).toContain(REVIEWER);
    expect(issue.message).not.toContain(OWNER);
  });

  it("expires_in_hours 必须是正整数且有上限", () => {
    expect(MAX_INVITE_EXPIRES_IN_HOURS).toBe(720);
    expect(
      expectOk(parseCreateInvitationBody({ ...validBody(), expires_in_hours: 1 })).expires_in_hours,
    ).toBe(1);
    expect(
      expectOk(parseCreateInvitationBody({ ...validBody(), expires_in_hours: 720 }))
        .expires_in_hours,
    ).toBe(720);

    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: 0 }), [
      "expires_in_hours",
    ]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: -1 }), [
      "expires_in_hours",
    ]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: 1.5 }), [
      "expires_in_hours",
    ]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: 721 }), [
      "expires_in_hours",
    ]);
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: Number.NaN }), [
      "expires_in_hours",
    ]);
    expectIssuePaths(
      parseCreateInvitationBody({ ...validBody(), expires_in_hours: Number.POSITIVE_INFINITY }),
      ["expires_in_hours"],
    );
    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), expires_in_hours: "72" }), [
      "expires_in_hours",
    ]);
  });

  it("identity_type 仅允许 email：其他取值一律校验失败（400 invalid_request 的来源）", () => {
    expect(expectOk(parseCreateInvitationBody(validBody())).identity_type).toBe("email");

    for (const value of ["phone", "EMAIL", "", "a".repeat(32), "email\nx", 1, undefined]) {
      const issue = expectSingleIssue(
        parseCreateInvitationBody({ ...validBody(), identity_type: value }),
        "identity_type",
      );
      expect(issue.message).toContain("email");
    }
  });

  it("normalized_value 长度与控制字符", () => {
    expect(
      expectOk(parseCreateInvitationBody({ ...validBody(), normalized_value: "v".repeat(320) }))
        .normalized_value,
    ).toHaveLength(320);

    expectIssuePaths(parseCreateInvitationBody({ ...validBody(), normalized_value: "" }), [
      "normalized_value",
    ]);
    expectIssuePaths(
      parseCreateInvitationBody({ ...validBody(), normalized_value: "v".repeat(321) }),
      ["normalized_value"],
    );
    expectIssuePaths(
      parseCreateInvitationBody({ ...validBody(), normalized_value: "a@b.c\u0000" }),
      ["normalized_value"],
    );
  });

  it("多余字段拒绝（例如试图指定邀请人或项目）", () => {
    expect(
      expectSingleIssue(parseCreateInvitationBody({ ...validBody(), invitee_user_id: "u_1" }), "")
        .message,
    ).toContain("invitee_user_id");
  });

  it("schema 可直接用于路由层，未通过时不抛异常", () => {
    expect(createInvitationBodySchema.safeParse(validBody()).success).toBe(true);
    expect(() => parseCreateInvitationBody(null)).not.toThrow();
    const result = parseCreateInvitationBody([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.path)).toEqual([""]);
    }
  });
});
