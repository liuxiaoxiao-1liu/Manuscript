import { describe, expect, it } from "vitest";

import { diffRounds } from "../../../../app/features/mr/round-diff";

describe("轮次对比差异（03 §5.4、§8）", () => {
  it("按 paragraph_id 对齐：新增 / 删除 / 修改 / 未变化四类均正确标记", () => {
    const previous = [
      { paragraph_id: "p0", content: "第一段" },
      { paragraph_id: "p1", content: "第二段" },
      { paragraph_id: "p2", content: "将被删除" },
    ];
    const current = [
      { paragraph_id: "p2-new", content: "新段落" },
      { paragraph_id: "p0", content: "第一段改" },
      { paragraph_id: "p1", content: "第二段" },
    ];
    const diff = diffRounds(previous, current);
    expect(diff).toEqual([
      {
        paragraph_id: "p2-new",
        kind: "added",
        before: null,
        after: "新段落",
      },
      {
        paragraph_id: "p0",
        kind: "changed",
        before: "第一段",
        after: "第一段改",
      },
      {
        paragraph_id: "p1",
        kind: "unchanged",
        before: "第二段",
        after: "第二段",
      },
      {
        paragraph_id: "p2",
        kind: "removed",
        before: "将被删除",
        after: null,
      },
    ]);
  });

  it("以 paragraph_id 判定身份而不是位置：同 ID 换位置仍是未变化", () => {
    const previous = [
      { paragraph_id: "p0", content: "甲" },
      { paragraph_id: "p1", content: "乙" },
    ];
    const current = [
      { paragraph_id: "p1", content: "乙" },
      { paragraph_id: "p0", content: "甲" },
    ];
    expect(diffRounds(previous, current).map((entry) => entry.kind)).toEqual([
      "unchanged",
      "unchanged",
    ]);
  });

  it("两轮均为空时无差异条目", () => {
    expect(diffRounds([], [])).toEqual([]);
  });
});
