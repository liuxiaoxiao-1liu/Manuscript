import { describe, expect, it } from "vitest";
import { isInternalPath, notificationTarget } from "../../../../app/features/notifications/target";

describe("通知跳转路径", () => {
  it("合并请求通知用项目 slug 指向 MR 详情", () => {
    expect(
      notificationTarget({
        resource_type: "merge_request",
        resource_id: "mr-1",
        project_id: "p-internal-id",
        project_slug: "demo",
      }),
    ).toBe("/projects/demo/mrs/mr-1");
  });

  it("项目级通知用项目 slug 指向项目概览", () => {
    expect(
      notificationTarget({
        resource_type: "project",
        resource_id: "p-1",
        project_id: "p-internal-id",
        project_slug: "demo",
      }),
    ).toBe("/projects/demo");
  });

  it("邀请通知不生成链接，resource_id 无法还原一次性兑换令牌", () => {
    expect(
      notificationTarget({
        resource_type: "invitation",
        resource_id: "inv-1",
        project_id: null,
        project_slug: null,
      }),
    ).toBeNull();
    expect(
      notificationTarget({
        resource_type: "invitation",
        resource_id: "inv-1",
        project_id: "p-internal-id",
        project_slug: "demo",
      }),
    ).toBeNull();
  });

  it("未识别的资源类型不生成链接", () => {
    expect(
      notificationTarget({
        resource_type: "unknown",
        resource_id: "x",
        project_id: "demo",
        project_slug: "demo",
      }),
    ).toBeNull();
  });

  it("缺少项目标识的 MR 通知不生成链接", () => {
    expect(
      notificationTarget({
        resource_type: "mr",
        resource_id: "mr-1",
        project_id: null,
        project_slug: null,
      }),
    ).toBeNull();
  });

  it("有 project_id 但 project_slug 为 null 时不生成链接", () => {
    expect(
      notificationTarget({
        resource_type: "merge_request",
        resource_id: "mr-1",
        project_id: "p-internal-id",
        project_slug: null,
      }),
    ).toBeNull();
    expect(
      notificationTarget({
        resource_type: "project",
        resource_id: "p-1",
        project_id: "p-internal-id",
        project_slug: null,
      }),
    ).toBeNull();
  });

  it("路径片段按编码透传，不会拼出跨站地址", () => {
    expect(
      notificationTarget({
        resource_type: "merge_request",
        resource_id: "../../evil",
        project_id: "p-internal-id",
        project_slug: "a/b",
      }),
    ).toBe("/projects/a%2Fb/mrs/..%2F..%2Fevil");
  });
});

describe("站内路径白名单", () => {
  it("接受站内相对路径", () => {
    expect(isInternalPath("/projects/demo/mrs/mr-1")).toBe(true);
  });

  it("拒绝空值、绝对地址与协议相对地址", () => {
    expect(isInternalPath(null)).toBe(false);
    expect(isInternalPath("https://example.com")).toBe(false);
    expect(isInternalPath("//example.com")).toBe(false);
    expect(isInternalPath("/\\example.com")).toBe(false);
    expect(isInternalPath("projects/demo")).toBe(false);
  });
});
