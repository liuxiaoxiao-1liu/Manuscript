import { describe, expect, it } from "vitest";
import { ERROR } from "../../../../app/features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../app/features/http/classify";
import { classifyExchangeFailure } from "../../../../app/invitations/[token]/exchange-error";
import { buildLoginHref, buildQueryString } from "../../../../app/projects/_lib/page-auth";
import { errorPolicy } from "../../../../app/shared/errors/policy";

const nextOf = (href: string): string => {
  const url = new URL(href, "http://manuscript.local");
  return url.searchParams.get("next") ?? "";
};

describe("登录回跳地址", () => {
  it("构造 /login?next= 并对站内路径编码", () => {
    expect(buildLoginHref("/my-projects")).toBe("/login?next=%2Fmy-projects");
    expect(nextOf(buildLoginHref("/my-projects"))).toBe("/my-projects");
  });

  it("保留原查询串（分页快照）", () => {
    const query = buildQueryString({ cursor: "c1", snapshot_token: "s1", empty: "" });
    expect(query).toBe("cursor=c1&snapshot_token=s1");

    const href = buildLoginHref("/my-projects", query);
    expect(href).toBe(
      `/login?next=${encodeURIComponent("/my-projects?cursor=c1&snapshot_token=s1")}`,
    );
    expect(nextOf(href)).toBe("/my-projects?cursor=c1&snapshot_token=s1");
  });

  it("保留 MR 详情轮次视图参数", () => {
    const href = buildLoginHref("/projects/demo/mrs/mr-1", "rounds=all");
    expect(nextOf(href)).toBe("/projects/demo/mrs/mr-1?rounds=all");
  });

  it("没有查询串时不追加问号", () => {
    expect(nextOf(buildLoginHref("/projects/demo/mrs/mr-1", ""))).toBe("/projects/demo/mrs/mr-1");
  });

  it("非法目标回我的项目", () => {
    expect(nextOf(buildLoginHref("https://evil.com"))).toBe("/my-projects");
    expect(nextOf(buildLoginHref("//evil.com"))).toBe("/my-projects");
    expect(nextOf(buildLoginHref("javascript:alert(1)"))).toBe("/my-projects");
    expect(nextOf(buildLoginHref("/\\evil.com"))).toBe("/my-projects");
  });
});

describe("跨项目视图页面的 401/404 分流", () => {
  it("未登录跳登录，资源不存在落 404", () => {
    expect(shouldRedirectToLogin(ERROR.unauthenticated)).toBe(true);
    expect(shouldNotFound(ERROR.unauthenticated)).toBe(false);
    expect(shouldNotFound(ERROR.not_found)).toBe(true);
    expect(shouldRedirectToLogin(ERROR.not_found)).toBe(false);
  });

  it("我的项目列表分页参数进入 next", () => {
    const query = buildQueryString({ cursor: "c2", snapshot_token: "s2" });
    expect(nextOf(buildLoginHref("/notifications", query))).toBe(
      "/notifications?cursor=c2&snapshot_token=s2",
    );
  });
});

describe("项目内资源页面的 401/404/403 分流", () => {
  it("401 跳登录且保留轮次参数", () => {
    expect(shouldRedirectToLogin(ERROR.unauthenticated)).toBe(true);
    expect(nextOf(buildLoginHref("/projects/demo/mrs/mr-1", "rounds=all"))).toBe(
      "/projects/demo/mrs/mr-1?rounds=all",
    );
  });

  it("404 落统一 404，不落登录", () => {
    expect(shouldNotFound(ERROR.not_found)).toBe(true);
    expect(shouldRedirectToLogin(ERROR.not_found)).toBe(false);
  });

  it("403 与项目归档原位提示，既不跳登录也不跳 404", () => {
    expect(shouldRedirectToLogin(ERROR.forbidden)).toBe(false);
    expect(shouldNotFound(ERROR.forbidden)).toBe(false);
    expect(shouldRedirectToLogin(ERROR.project_archived)).toBe(false);
    expect(shouldNotFound(ERROR.project_archived)).toBe(false);
  });

  it("成员、分支、冲突页的 next 指向本页", () => {
    expect(nextOf(buildLoginHref("/projects/demo/members"))).toBe("/projects/demo/members");
    expect(nextOf(buildLoginHref("/projects/demo/branches/b-1"))).toBe(
      "/projects/demo/branches/b-1",
    );
    expect(nextOf(buildLoginHref("/projects/demo/mrs/mr-1/conflicts"))).toBe(
      "/projects/demo/mrs/mr-1/conflicts",
    );
  });
});

describe("邀请兑换页的失败分流", () => {
  it("未登录先登录并回兑换页，不当 404 也不当链接无效", () => {
    expect(classifyExchangeFailure(ERROR.unauthenticated)).toBe("login");
    expect(nextOf(buildLoginHref("/invitations/tok-1"))).toBe("/invitations/tok-1");
  });

  it("not_found 走统一 404", () => {
    expect(classifyExchangeFailure(ERROR.not_found)).toBe("not_found");
  });

  it("邀请失效与角色非法统一「链接无效」", () => {
    expect(classifyExchangeFailure(ERROR.invite_invalid)).toBe("invalid");
    expect(classifyExchangeFailure(ERROR.invite_role_invalid)).toBe("invalid");
  });

  it("身份匹配且项目已归档：归档分类与归档文案，不伪装成链接无效", () => {
    expect(classifyExchangeFailure(ERROR.project_archived)).toBe("archived");
    expect(classifyExchangeFailure(ERROR.project_archived)).not.toBe("invalid");
    expect(classifyExchangeFailure(ERROR.project_archived)).not.toBe("unexpected");
    expect(errorPolicy(ERROR.project_archived)).toEqual({
      kind: "read_only",
      message: "该项目已归档，仅可查看",
    });
  });

  it("其余错误不伪装成链接无效", () => {
    expect(classifyExchangeFailure(ERROR.forbidden)).toBe("unexpected");
    expect(classifyExchangeFailure(ERROR.rate_limited)).toBe("unexpected");
  });
});
