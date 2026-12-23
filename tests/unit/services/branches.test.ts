/**
 * 分支详情投影的纯函数（02 §2.1.4 顺序、02 §2.1.6 墓碑、01 §3 分支归属）。
 */
import { describe, expect, it } from "vitest";

import { BRANCH_COMMIT_SOURCE } from "@server/repositories";
import type { ParagraphVersionRow } from "@server/repositories";
import { isBranchWritable, projectBranchParagraphs } from "@server/services/branches";

function row(
  overrides: Partial<ParagraphVersionRow> & { readonly position: number },
): ParagraphVersionRow {
  const { position, ...rest } = overrides;
  return {
    id: `version-${String(position)}`,
    projectId: "project-1",
    paragraphId: `paragraph-${String(position)}`,
    sourceType: BRANCH_COMMIT_SOURCE,
    sourceId: "commit-1",
    position,
    content: `content-${String(position)}`,
    contentHash: "hash",
    isTombstone: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...rest,
  };
}

describe("分支可写判定（01 §3 分支归属优先、02 §8 归档）", () => {
  it("仅分支所有者且项目未归档时可写", () => {
    expect(isBranchWritable("u-author", "u-author", false)).toBe(true);
    expect(isBranchWritable("u-owner", "u-author", false)).toBe(false);
    expect(isBranchWritable("u-reviewer", "u-author", false)).toBe(false);
    expect(isBranchWritable(null, "u-author", false)).toBe(false);
    expect(isBranchWritable("u-author", "u-author", true)).toBe(false);
  });
});

describe("分支段落投影（顺序与墓碑）", () => {
  it("过滤 tombstone、按 position 升序、只输出白名单三键", () => {
    const projected = projectBranchParagraphs([
      row({ position: 2, paragraphId: "p-2", content: "第三段" }),
      row({ position: 0, paragraphId: "p-0", content: "第一段" }),
      row({
        position: 1,
        paragraphId: "p-1",
        content: "",
        contentHash: "empty-hash",
        isTombstone: true,
      }),
    ]);

    expect(projected).toEqual([
      { paragraph_id: "p-0", position: 0, content: "第一段" },
      { paragraph_id: "p-2", position: 2, content: "第三段" },
    ]);
    expect(Object.keys(projected[0] ?? {}).sort()).toEqual(["content", "paragraph_id", "position"]);
    expect(projected.some((item) => item.paragraph_id === "p-1")).toBe(false);
    expect(projected.map((item) => item.position)).toEqual([0, 2]);
  });

  it("快照全是 tombstone 时输出空数组", () => {
    expect(
      projectBranchParagraphs([
        row({ position: 0, isTombstone: true, content: "", contentHash: "empty-hash" }),
      ]),
    ).toEqual([]);
  });
});
