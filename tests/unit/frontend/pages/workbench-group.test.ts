import { describe, expect, it } from "vitest";

import {
  countWorkbenchEntries,
  filterAssigneeEntries,
  groupWorkbenchEntries,
  resolveWorkbenchProjectEntries,
  shouldLoadWorkbenchProject,
  type WorkbenchMrEntry,
} from "../../../../app/features/workbench/group";
import { ApiError } from "../../../../app/shared/api/client";
import type { MergeRequestListItem } from "../../../../app/shared/api/types";

function makeMr(
  overrides: Partial<MergeRequestListItem> & Pick<MergeRequestListItem, "mr_id" | "status">,
): MergeRequestListItem {
  return {
    project_id: "p-1",
    round_number: 1,
    self_review: false,
    close_reason: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    viewer_relation: "assignee",
    ...overrides,
  };
}

function makeEntry(projectSlug: string, mr: MergeRequestListItem): WorkbenchMrEntry {
  return { projectSlug, projectName: projectSlug.toUpperCase(), mr };
}

const ENTRIES: WorkbenchMrEntry[] = [
  makeEntry(
    "a",
    makeMr({
      mr_id: "m1",
      status: "in_review_awaiting_reviewer",
      updated_at: "2026-01-02T00:00:00.000Z",
    }),
  ),
  makeEntry(
    "b",
    makeMr({
      mr_id: "m2",
      status: "in_review_awaiting_reviewer",
      updated_at: "2026-01-02T00:00:00.000Z",
    }),
  ),
  makeEntry(
    "a",
    makeMr({
      mr_id: "m3",
      status: "in_review_awaiting_reviewer",
      updated_at: "2026-01-03T00:00:00.000Z",
    }),
  ),
  makeEntry("a", makeMr({ mr_id: "m4", status: "in_review_awaiting_author" })),
  makeEntry("a", makeMr({ mr_id: "m5", status: "approved_pending_merge" })),
  makeEntry("a", makeMr({ mr_id: "m6", status: "approved_conflicted" })),
  makeEntry("a", makeMr({ mr_id: "m7", status: "merged" })),
  makeEntry("a", makeMr({ mr_id: "m8", status: "closed" })),
  makeEntry("a", makeMr({ mr_id: "m9", status: "pending_assignment" })),
  makeEntry(
    "a",
    makeMr({
      mr_id: "m10",
      status: "in_review_awaiting_reviewer",
      viewer_relation: "collaborator",
    }),
  ),
  makeEntry("a", makeMr({ mr_id: "m11", status: "merged", viewer_relation: "author" })),
];

describe("审稿工作台筛选与分组（04-uiux §2.3/§3.3）", () => {
  it("只保留 viewer_relation === assignee 的条目", () => {
    expect(filterAssigneeEntries(ENTRIES).map((entry) => entry.mr.mr_id)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
      "m5",
      "m6",
      "m7",
      "m8",
      "m9",
    ]);
  });

  it("五个状态分组顺序与标题固定，非五组状态被排除", () => {
    const groups = groupWorkbenchEntries(ENTRIES);
    expect(groups.map((group) => group.status)).toEqual([
      "in_review_awaiting_reviewer",
      "in_review_awaiting_author",
      "approved_pending_merge",
      "approved_conflicted",
      "merged",
    ]);
    expect(groups.map((group) => group.title)).toEqual([
      "待我审",
      "等待作者",
      "已通过·待合并",
      "已通过·冲突待解",
      "已通过·已合入",
    ]);
    expect(groups[0]?.items.map((entry) => entry.mr.mr_id)).toEqual(["m3", "m1", "m2"]);
    expect(groups[1]?.items.map((entry) => entry.mr.mr_id)).toEqual(["m4"]);
    expect(groups[2]?.items.map((entry) => entry.mr.mr_id)).toEqual(["m5"]);
    expect(groups[3]?.items.map((entry) => entry.mr.mr_id)).toEqual(["m6"]);
    expect(groups[4]?.items.map((entry) => entry.mr.mr_id)).toEqual(["m7"]);
    expect(countWorkbenchEntries(groups)).toBe(7);
  });

  it("分组条目保留项目 slug 与名称", () => {
    const first = groupWorkbenchEntries(ENTRIES)[0]?.items[0];
    expect(first?.projectSlug).toBe("a");
    expect(first?.projectName).toBe("A");
    expect(first?.mr.mr_id).toBe("m3");
  });

  it("空输入仍返回五组且计数为 0", () => {
    const groups = groupWorkbenchEntries([]);
    expect(groups).toHaveLength(5);
    expect(groups.every((group) => group.items.length === 0)).toBe(true);
    expect(countWorkbenchEntries(groups)).toBe(0);
  });
});

describe("工作台项目加载容错（02-backend §8、03-frontend §4.1）", () => {
  const apiError = (code: "project_archived" | "not_found" | "forbidden"): ApiError =>
    new ApiError({ code, message: "服务端错误", status: 410, requestId: "req-1" });

  it("归档项目被跳过，不请求其 MR 列表", () => {
    expect(shouldLoadWorkbenchProject({ archived: false })).toBe(true);
    expect(shouldLoadWorkbenchProject({ archived: true })).toBe(false);
  });

  it("单个项目返回 410 project_archived 或 404 not_found 时跳过，不导致整页失败", () => {
    const project = { slug: "demo", name: "演示" };
    expect(
      resolveWorkbenchProjectEntries(project, {
        kind: "failure",
        error: apiError("project_archived"),
      }),
    ).toEqual({ kind: "ok", entries: [] });
    expect(
      resolveWorkbenchProjectEntries(project, {
        kind: "failure",
        error: apiError("not_found"),
      }),
    ).toEqual({ kind: "ok", entries: [] });
  });

  it("其余项目级错误原样上抛，不静默吞掉", () => {
    const error = apiError("forbidden");
    expect(
      resolveWorkbenchProjectEntries({ slug: "demo", name: "演示" }, { kind: "failure", error }),
    ).toEqual({ kind: "failure", error });
  });

  it("正常响应把项目 slug 与名称带入条目", () => {
    const mr = makeMr({ mr_id: "m1", status: "in_review_awaiting_reviewer" });
    expect(
      resolveWorkbenchProjectEntries({ slug: "demo", name: "演示" }, { kind: "ok", items: [mr] }),
    ).toEqual({
      kind: "ok",
      entries: [{ projectSlug: "demo", projectName: "演示", mr }],
    });
  });
});
