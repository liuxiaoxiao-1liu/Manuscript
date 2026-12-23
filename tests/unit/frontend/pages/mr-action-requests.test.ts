import { afterEach, describe, expect, it, vi } from "vitest";

import {
  addCollaboratorRequest,
  createClientRequestId,
  mrApiBase,
  mrEntryParamKind,
  mrEntryRequest,
  removeCollaboratorRequest,
  type MrEntryRequestParams,
  type MrRequestSpec,
} from "../../../../app/features/mr/action-requests";
import type { MrEntryId } from "../../../../app/shared/mr/actions";
import type { MergeRequestDetail } from "../../../../app/shared/api/types";

const PARAMS: MrEntryRequestParams = {
  slug: "demo",
  mrId: "mr-1",
  expectedMainRevisionToken: "tok-1",
  clientRequestId: "req-1",
  assigneeId: "user-2",
};

const BASE = "/api/projects/demo/merge-requests/mr-1";

const post = (suffix: string, body: Record<string, unknown> | null = null): MrRequestSpec => ({
  method: "POST",
  path: `${BASE}/${suffix}`,
  body,
});

/**
 * 每个入口 id 的请求逐条断言（03-frontend §2、§3；后端路由清单见 app/api/projects/[slug]/merge-requests）。
 * 期望值写全 method / path / body，失败时可以直接定位到入口。
 */
const REQUEST_CASES: ReadonlyArray<readonly [MrEntryId, MrRequestSpec | null]> = [
  ["assign-reviewer", post("assign", { assignee_id: "user-2" })],
  ["revoke-assignment", post("unassign")],
  ["reassign", post("assign", { assignee_id: "user-2" })],
  ["approve", post("approve")],
  ["request-changes", post("request-changes")],
  ["reject-assignment", post("reject-assignment")],
  ["resubmit", post("resubmit")],
  ["resolve-and-resubmit", post("resolve-conflict")],
  ["merge", post("merge", { expected_main_revision_token: "tok-1", client_request_id: "req-1" })],
  ["return", post("return")],
  ["manage-collaborators", null],
  ["withdraw", post("withdraw")],
  ["close", post("close")],
  ["end-request-withdraw", post("withdraw")],
  ["end-request-close", post("close")],
];

describe("mrEntryRequest 入口 → 写请求映射", () => {
  it.each(REQUEST_CASES)("%s 映射到真实的 method / path / body", (entryId, expected) => {
    expect(mrEntryRequest(entryId, PARAMS)).toEqual(expected);
  });

  it("15 个入口 id 全部被覆盖，没有遗漏", () => {
    const covered = REQUEST_CASES.map(([entryId]) => entryId);
    expect(covered).toHaveLength(15);
    expect(new Set(covered).size).toBe(15);
  });

  it("合并 body 只含 expected_main_revision_token 与 client_request_id", () => {
    const spec = mrEntryRequest("merge", {
      slug: "demo",
      mrId: "mr-1",
      expectedMainRevisionToken: "main-token-9",
      clientRequestId: "client-req-9",
    });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/merge",
      body: {
        expected_main_revision_token: "main-token-9",
        client_request_id: "client-req-9",
      },
    });
    expect(Object.keys(spec?.body ?? {}).sort()).toEqual([
      "client_request_id",
      "expected_main_revision_token",
    ]);
  });

  it("合并 body 的 expected_main_revision_token 直接使用 MR 详情 DTO 的 main_revision_token", () => {
    const detail: MergeRequestDetail = {
      mr_id: "mr-detail-1",
      project_id: "project-1",
      status: "approved_pending_merge",
      round_number: 2,
      self_review: false,
      close_reason: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
      viewer_relation: "assignee",
      viewer_relations: ["assignee", "owner"],
      author_id: "author-1",
      assignee_id: "reviewer-1",
      main_revision_token: "detail-main-token-7",
    };
    const spec = mrEntryRequest("merge", {
      slug: "demo",
      mrId: detail.mr_id,
      expectedMainRevisionToken: detail.main_revision_token,
      clientRequestId: "client-req-detail-7",
    });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-detail-1/merge",
      body: {
        expected_main_revision_token: "detail-main-token-7",
        client_request_id: "client-req-detail-7",
      },
    });
  });

  it("end-request-withdraw 走 withdraw，end-request-close 走 close（03 §3）", () => {
    expect(mrEntryRequest("end-request-withdraw", PARAMS)?.path).toBe(`${BASE}/withdraw`);
    expect(mrEntryRequest("end-request-close", PARAMS)?.path).toBe(`${BASE}/close`);
  });

  it("指派与改派共用 assign 端点，按状态由服务端转移守卫判定", () => {
    const assign = mrEntryRequest("assign-reviewer", {
      slug: "demo",
      mrId: "mr-1",
      assigneeId: "u-9",
    });
    const reassign = mrEntryRequest("reassign", { slug: "demo", mrId: "mr-1", assigneeId: "u-9" });
    expect(assign).toEqual({
      method: "POST",
      path: `${BASE}/assign`,
      body: { assignee_id: "u-9" },
    });
    expect(reassign).toEqual(assign);
  });
});

describe("mrEntryRequest 参数缺失不猜数据", () => {
  it("指派缺少 assigneeId（未传 / 空串 / 空白）返回 null", () => {
    expect(mrEntryRequest("assign-reviewer", { slug: "demo", mrId: "mr-1" })).toBeNull();
    expect(mrEntryRequest("reassign", { slug: "demo", mrId: "mr-1", assigneeId: "" })).toBeNull();
    expect(
      mrEntryRequest("reassign", { slug: "demo", mrId: "mr-1", assigneeId: "   " }),
    ).toBeNull();
  });

  it("合并缺少 expected_main_revision_token 或 client_request_id 返回 null", () => {
    expect(
      mrEntryRequest("merge", { slug: "demo", mrId: "mr-1", clientRequestId: "req-1" }),
    ).toBeNull();
    expect(
      mrEntryRequest("merge", { slug: "demo", mrId: "mr-1", expectedMainRevisionToken: "tok-1" }),
    ).toBeNull();
    expect(
      mrEntryRequest("merge", {
        slug: "demo",
        mrId: "mr-1",
        expectedMainRevisionToken: "  ",
        clientRequestId: "req-1",
      }),
    ).toBeNull();
  });

  it("mrEntryParamKind 标注每个入口需要的参数类型", () => {
    expect(mrEntryParamKind("assign-reviewer")).toBe("assignee_id");
    expect(mrEntryParamKind("reassign")).toBe("assignee_id");
    expect(mrEntryParamKind("merge")).toBe("merge_token");
    expect(mrEntryParamKind("manage-collaborators")).toBe("collaborator_panel");
    expect(mrEntryParamKind("approve")).toBe("none");
    expect(mrEntryParamKind("withdraw")).toBe("none");
    expect(mrEntryParamKind("resolve-and-resubmit")).toBe("none");
  });
});

describe("协作者增删请求", () => {
  it("新增协作者 POST .../[mrId]/collaborators { user_id }", () => {
    expect(addCollaboratorRequest({ slug: "demo", mrId: "mr-1", userId: "user-7" })).toEqual({
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators",
      body: { user_id: "user-7" },
    });
  });

  it("移除协作者 DELETE .../[mrId]/collaborators/[userId]，无 body", () => {
    expect(removeCollaboratorRequest({ slug: "demo", mrId: "mr-1", userId: "user-7" })).toEqual({
      method: "DELETE",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators/user-7",
      body: null,
    });
  });

  it("用户 ID 为空时返回 null；路径段做 URL 编码", () => {
    expect(addCollaboratorRequest({ slug: "demo", mrId: "mr-1", userId: " " })).toBeNull();
    expect(removeCollaboratorRequest({ slug: "demo", mrId: "mr-1", userId: "" })).toBeNull();
    expect(removeCollaboratorRequest({ slug: "demo", mrId: "mr-1", userId: "u/2" })?.path).toBe(
      "/api/projects/demo/merge-requests/mr-1/collaborators/u%2F2",
    );
    expect(mrApiBase("a b", "m/1")).toBe("/api/projects/a%20b/merge-requests/m%2F1");
  });
});

describe("createClientRequestId", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("优先使用 crypto.randomUUID 的具体返回值", () => {
    vi.stubGlobal("crypto", { randomUUID: () => "uuid-fixed-1" });
    expect(createClientRequestId()).toBe("uuid-fixed-1");
  });

  it("没有 randomUUID 时退化为带前缀的随机串", () => {
    vi.stubGlobal("crypto", {});
    const first = createClientRequestId();
    const second = createClientRequestId();
    expect(first).toMatch(/^mr-[a-z0-9]+-[a-z0-9]+$/);
    expect(second).toMatch(/^mr-[a-z0-9]+-[a-z0-9]+$/);
  });
});
