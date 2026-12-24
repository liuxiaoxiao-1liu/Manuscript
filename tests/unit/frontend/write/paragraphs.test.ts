import { describe, expect, it } from "vitest";

import {
  addParagraphDraft,
  createParagraphDrafts,
  editParagraphDraft,
  removeParagraphDraft,
  toCommitParagraphs,
} from "../../../../app/features/write/paragraphs";

const BRANCH_PARAGRAPHS = [
  { paragraph_id: "p-1", position: 0, content: "第一段" },
  { paragraph_id: "p-2", position: 1, content: "第二段" },
];

describe("分支提交段落纯函数变换", () => {
  it("按服务端段落顺序初始化，保留 paragraph_id、content 与稳定本地 key", () => {
    const drafts = createParagraphDrafts(BRANCH_PARAGRAPHS);
    expect(drafts).toEqual([
      { paragraph_id: "p-1", content: "第一段", key: "existing:p-1" },
      { paragraph_id: "p-2", content: "第二段", key: "existing:p-2" },
    ]);
    expect(Object.keys(drafts[0] ?? {}).sort()).toEqual(["content", "key", "paragraph_id"]);
    expect(BRANCH_PARAGRAPHS[0]).toEqual({ paragraph_id: "p-1", position: 0, content: "第一段" });
  });

  it("新增段落在末尾追加 paragraph_id 为 null 的空段落，本地 key 不与已有 key 冲突", () => {
    const drafts = createParagraphDrafts(BRANCH_PARAGRAPHS);
    const added = addParagraphDraft(drafts);
    expect(added).toEqual([
      { paragraph_id: "p-1", content: "第一段", key: "existing:p-1" },
      { paragraph_id: "p-2", content: "第二段", key: "existing:p-2" },
      { paragraph_id: null, content: "", key: "new:0" },
    ]);
    const twice = addParagraphDraft(added);
    expect(twice[3]?.key).toBe("new:1");
    expect(new Set(twice.map((draft) => draft.key)).size).toBe(4);
    expect(drafts).toHaveLength(2);
    expect(drafts[2]).toBeUndefined();
  });

  it("编辑指定索引的正文，越界索引原样返回内容", () => {
    const drafts = createParagraphDrafts(BRANCH_PARAGRAPHS);
    const edited = editParagraphDraft(drafts, 1, "改写后的第二段");
    expect(edited).toEqual([
      { paragraph_id: "p-1", content: "第一段", key: "existing:p-1" },
      { paragraph_id: "p-2", content: "改写后的第二段", key: "existing:p-2" },
    ]);
    expect(drafts[1]?.content).toBe("第二段");
    expect(editParagraphDraft(drafts, 5, "越界")).toEqual(drafts);
    expect(editParagraphDraft(drafts, -1, "越界")).toEqual(drafts);
  });

  it("删除指定索引段落，越界索引不删除任何段落", () => {
    const drafts = createParagraphDrafts(BRANCH_PARAGRAPHS);
    expect(removeParagraphDraft(drafts, 0)).toEqual([
      { paragraph_id: "p-2", content: "第二段", key: "existing:p-2" },
    ]);
    expect(drafts).toHaveLength(2);
    expect(removeParagraphDraft(drafts, 9)).toEqual(drafts);
  });

  it("转提交体保持数组顺序与 null 段落 ID", () => {
    const drafts = addParagraphDraft(createParagraphDrafts(BRANCH_PARAGRAPHS));
    const edited = editParagraphDraft(drafts, 2, "新增内容");
    const committed = toCommitParagraphs(edited);
    expect(committed).toEqual([
      { paragraph_id: "p-1", content: "第一段" },
      { paragraph_id: "p-2", content: "第二段" },
      { paragraph_id: null, content: "新增内容" },
    ]);
    expect(toCommitParagraphs(removeParagraphDraft(edited, 1))).toEqual([
      { paragraph_id: "p-1", content: "第一段" },
      { paragraph_id: null, content: "新增内容" },
    ]);
  });

  it("可提交空数组（省略全部旧段落由服务端写墓碑）", () => {
    expect(toCommitParagraphs([])).toEqual([]);
  });
});
