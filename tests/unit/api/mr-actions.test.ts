import { describe, expect, it } from "vitest";
import { MR_STATUS } from "@contracts/enums";
import {
  parseAssignMrBody,
  parseCollaboratorBody,
  parseCreateMrBody,
  parseEmptyBody,
  parseMemberRemovalBody,
  parseMergeMrBody,
  parseOwnershipTransferBody,
} from "@server/api";
import { expectIssuePaths, expectOk, expectSingleIssue } from "./support/assertions";

const MERGED = MR_STATUS[6];

describe("创建 MR（T1 / T2）", () => {
  it("只接受 branch_id", () => {
    expect(expectOk(parseCreateMrBody({ branch_id: "br_1" }))).toEqual({ branch_id: "br_1" });
  });

  it("缺 branch_id 拒绝", () => {
    expectIssuePaths(parseCreateMrBody({}), ["branch_id"]);
  });

  it("branch_id 形状非法拒绝", () => {
    expectIssuePaths(parseCreateMrBody({ branch_id: "" }), ["branch_id"]);
    expectIssuePaths(parseCreateMrBody({ branch_id: 7 }), ["branch_id"]);
    expectIssuePaths(parseCreateMrBody({ branch_id: "a".repeat(129) }), ["branch_id"]);
    expectIssuePaths(parseCreateMrBody({ branch_id: "br\u0000_1" }), ["branch_id"]);
  });

  it("多余字段拒绝（含试图自带状态的载荷）", () => {
    const extra = expectSingleIssue(parseCreateMrBody({ branch_id: "br_1", status: MERGED }), "");
    expect(extra.message).toContain("status");
  });
});

describe("指派 / 改派（T3 / T15）", () => {
  it("只接受 assignee_id", () => {
    expect(expectOk(parseAssignMrBody({ assignee_id: "u_2" }))).toEqual({ assignee_id: "u_2" });
  });

  it("缺字段与多余字段都拒绝", () => {
    expectIssuePaths(parseAssignMrBody({}), ["assignee_id"]);
    expectIssuePaths(parseAssignMrBody({ assignee_id: "u_2", role: "REVIEWER" }), [""]);
  });
});

describe("合并（T10 / T11）", () => {
  it("两个字段齐备才通过", () => {
    expect(
      expectOk(
        parseMergeMrBody({ expected_main_revision_token: "tok-1", client_request_id: "req-1" }),
      ),
    ).toEqual({ expected_main_revision_token: "tok-1", client_request_id: "req-1" });
  });

  it("缺 expected_main_revision_token 拒绝", () => {
    expectIssuePaths(parseMergeMrBody({ client_request_id: "req-1" }), [
      "expected_main_revision_token",
    ]);
  });

  it("缺 client_request_id 拒绝", () => {
    expectIssuePaths(parseMergeMrBody({ expected_main_revision_token: "tok-1" }), [
      "client_request_id",
    ]);
  });

  it("两个字段都缺时按声明顺序报出", () => {
    expectIssuePaths(parseMergeMrBody({}), ["expected_main_revision_token", "client_request_id"]);
  });

  it("空串与超长令牌拒绝", () => {
    expectIssuePaths(
      parseMergeMrBody({ expected_main_revision_token: "", client_request_id: "req-1" }),
      ["expected_main_revision_token"],
    );
    expectIssuePaths(
      parseMergeMrBody({
        expected_main_revision_token: "t".repeat(513),
        client_request_id: "req-1",
      }),
      ["expected_main_revision_token"],
    );
    expectIssuePaths(
      parseMergeMrBody({ expected_main_revision_token: "tok-1", client_request_id: "" }),
      ["client_request_id"],
    );
  });
});

describe("无 body 的动作（拒绝指派 / 请求修改 / 通过 / 重新提交 / 撤回 / 关闭 / 退回）", () => {
  it("缺省 body 视为空对象", () => {
    expect(expectOk(parseEmptyBody(undefined))).toEqual({});
    expect(expectOk(parseEmptyBody({}))).toEqual({});
  });

  it("null 与多余字段拒绝", () => {
    expectIssuePaths(parseEmptyBody(null), [""]);
    expect(expectSingleIssue(parseEmptyBody({ close_reason: MERGED }), "").message).toContain(
      "close_reason",
    );
  });
});

describe("协作者增删 / 成员移出 / 所有权交接", () => {
  it("协作者只接受 user_id", () => {
    expect(expectOk(parseCollaboratorBody({ user_id: "u_3" }))).toEqual({ user_id: "u_3" });
    expectIssuePaths(parseCollaboratorBody({}), ["user_id"]);
    expectIssuePaths(parseCollaboratorBody({ user_id: "" }), ["user_id"]);
    expectIssuePaths(parseCollaboratorBody({ user_id: "u_3", mr_id: "mr_1" }), [""]);
  });

  it("成员移出只接受 user_id", () => {
    expect(expectOk(parseMemberRemovalBody({ user_id: "u_4" }))).toEqual({ user_id: "u_4" });
    expectIssuePaths(parseMemberRemovalBody({}), ["user_id"]);
    expectIssuePaths(parseMemberRemovalBody({ user_id: "u_4", role: "AUTHOR" }), [""]);
  });

  it("所有权交接只接受 target_user_id", () => {
    expect(expectOk(parseOwnershipTransferBody({ target_user_id: "u_5" }))).toEqual({
      target_user_id: "u_5",
    });
    expectIssuePaths(parseOwnershipTransferBody({}), ["target_user_id"]);
    expectIssuePaths(parseOwnershipTransferBody({ target_user_id: "u_5", owner_id: "u_1" }), [""]);
  });

  it("非对象 body 不抛异常，按根级错误返回", () => {
    for (const body of [null, undefined, "text", 42, [], true]) {
      const result = parseCreateMrBody(body);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map((issue) => issue.path)).toEqual([""]);
      }
    }
  });
});
