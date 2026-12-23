/**
 * 冲突面板双视图投影的纯函数测试（02 §9 双视图键集、02 §2.1.7 三快照交集、05 §3 #6）。
 */
import { describe, expect, it } from "vitest";

import {
  EMPTY_CONTENT_HASH,
  computeContentHash,
  type ContentSnapshot,
  type ParagraphSnapshotEntry,
  type SnapshotTriple,
} from "@server/domain/content-snapshot";
import {
  AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
  findForbiddenKeysDeep,
  projectAuthorConflictPanel,
  projectOwnerConflictPanel,
} from "@server/services/conflicts";

const active = (
  paragraphId: string,
  position: number,
  content: string,
): ParagraphSnapshotEntry => ({
  paragraphId,
  position,
  content,
  contentHash: computeContentHash(content),
  isTombstone: false,
});

const tombstone = (paragraphId: string, position: number): ParagraphSnapshotEntry => ({
  paragraphId,
  position,
  content: "",
  contentHash: EMPTY_CONTENT_HASH,
  isTombstone: true,
});

const snap = (...entries: ParagraphSnapshotEntry[]): ContentSnapshot => ({ entries });

function tripleOf(
  base: ContentSnapshot,
  current: ContentSnapshot,
  head: ContentSnapshot,
): SnapshotTriple {
  return { base, current, head };
}

function containsNull(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsNull);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).some(containsNull);
  }
  return value === null;
}

describe("主编全量版投影（02 §9）", () => {
  const triple = tripleOf(
    snap(active("p0", 0, "基线0"), active("p1", 1, "基线1"), active("p2", 2, "基线2")),
    snap(active("p0", 0, "主干0"), active("p1", 1, "基线1"), active("p2", 2, "主干2")),
    snap(active("p0", 0, "分支0"), active("p1", 1, "分支1"), active("p2", 2, "基线2")),
  );

  it("冲突段取自 mainChanged ∩ branchChanged，含全量字段与来源历史", () => {
    const panel = projectOwnerConflictPanel({
      triple,
      mainHistory: [
        { version_no: 1, date_utc: "2026-01-01", source_mr_id: "mr-source-1" },
        { version_no: 2, date_utc: "2026-01-02", source_mr_id: null },
      ],
      competing_mr_ids: ["mr-competing-1"],
      queue_position: 2,
      other_conflicts: [{ paragraph_id: "p9", mr_id: "mr-other" }],
      segment_owners: [{ paragraph_id: "p0", owner_id: "u-owner" }],
    });

    expect(panel).toEqual({
      scope: "owner_full",
      conflict_segments: [
        { paragraph_id: "p0", main_content: "主干0", branch_content: "分支0", anchor: 0 },
      ],
      competing_mr_ids: ["mr-competing-1"],
      queue_position: 2,
      other_conflicts: [{ paragraph_id: "p9", mr_id: "mr-other" }],
      segment_owners: [{ paragraph_id: "p0", owner_id: "u-owner" }],
      main_history: [
        { version_no: 1, date_utc: "2026-01-01", source_mr_id: "mr-source-1" },
        { version_no: 2, date_utc: "2026-01-02", source_mr_id: null },
      ],
      resubmit_action: false,
    });
    expect(Object.keys(panel).sort()).toEqual([
      "competing_mr_ids",
      "conflict_segments",
      "main_history",
      "other_conflicts",
      "queue_position",
      "resubmit_action",
      "scope",
      "segment_owners",
    ]);
    expect(Object.keys(panel.conflict_segments[0] ?? {}).sort()).toEqual([
      "anchor",
      "branch_content",
      "main_content",
      "paragraph_id",
    ]);
    expect(Object.keys(panel.main_history[0] ?? {}).sort()).toEqual([
      "date_utc",
      "source_mr_id",
      "version_no",
    ]);
  });

  it("多段冲突按主干 position 升序排列，墓碑段落内容为空串且 anchor 仍取 position", () => {
    const multi = tripleOf(
      snap(active("p-z", 0, "基线z"), active("p-m", 1, "基线m"), active("p-a", 2, "基线a")),
      snap(active("p-a", 2, "主干a"), active("p-z", 0, "主干z"), active("p-m", 1, "基线m")),
      snap(
        tombstone("p-a", 2),
        active("p-z", 0, "分支z"),
        active("p-m", 1, "基线m"),
        active("p-a-dup", 3, "不应出现"),
      ),
    );
    const panel = projectOwnerConflictPanel({ triple: multi, mainHistory: [] });

    expect(panel.conflict_segments).toEqual([
      { paragraph_id: "p-z", main_content: "主干z", branch_content: "分支z", anchor: 0 },
      { paragraph_id: "p-a", main_content: "主干a", branch_content: "", anchor: 2 },
    ]);
    expect(panel.competing_mr_ids).toEqual([]);
    expect(panel.queue_position).toBeNull();
    expect(panel.other_conflicts).toEqual([]);
    expect(panel.segment_owners).toEqual([]);
  });

  it("两侧变更无交集时冲突段为空数组", () => {
    const disjoint = tripleOf(
      snap(active("p0", 0, "基线0"), active("p1", 1, "基线1")),
      snap(active("p0", 0, "基线0"), active("p1", 1, "主干1")),
      snap(active("p0", 0, "分支0"), active("p1", 1, "基线1")),
    );
    const panel = projectOwnerConflictPanel({ triple: disjoint, mainHistory: [] });
    expect(panel.conflict_segments).toEqual([]);
  });
});

describe("发起人受限版投影（02 §9 白名单）", () => {
  const triple = tripleOf(
    snap(active("p0", 0, "基线0"), active("p1", 1, "基线1")),
    snap(active("p0", 0, "主干0"), active("p1", 1, "主干1")),
    snap(active("p0", 0, "分支0"), active("p1", 1, "分支1")),
  );

  it("顶层与子键集严格等于白名单，resubmit_action 恒为 true", () => {
    const panel = projectAuthorConflictPanel({
      triple,
      mainHistory: [{ version_no: 1, date_utc: "2026-01-01" }],
    });

    expect(panel).toEqual({
      conflict_segments: [
        { paragraph_id: "p0", main_content: "主干0", branch_content: "分支0", anchor: 0 },
        { paragraph_id: "p1", main_content: "主干1", branch_content: "分支1", anchor: 1 },
      ],
      main_history: [{ version_no: 1, date_utc: "2026-01-01" }],
      resubmit_action: true,
    });
    expect(Object.keys(panel).sort()).toEqual([
      "conflict_segments",
      "main_history",
      "resubmit_action",
    ]);
    expect(Object.keys(panel.conflict_segments[0] ?? {}).sort()).toEqual([
      "anchor",
      "branch_content",
      "main_content",
      "paragraph_id",
    ]);
    expect(Object.keys(panel.main_history[0] ?? {}).sort()).toEqual(["date_utc", "version_no"]);
  });

  it("递归扫描无禁键、无被禁 ID、无 null 占位", () => {
    const panel = projectAuthorConflictPanel({
      triple,
      mainHistory: [{ version_no: 3, date_utc: "2026-03-04" }],
    });

    expect(findForbiddenKeysDeep(panel, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([]);
    expect(containsNull(panel)).toBe(false);
    const serialized = JSON.stringify(panel);
    for (const marker of [
      "competing_mr_ids",
      "queue_position",
      "other_conflicts",
      "segment_owners",
      "source_mr_id",
      "mr-source-1",
      "mr-competing-1",
    ]) {
      expect(serialized).not.toContain(marker);
    }
  });
});

describe("递归禁键扫描辅助", () => {
  it("能命中嵌套对象与数组中的禁键，并按名称排序返回", () => {
    const value = {
      conflict_segments: [{ paragraph_id: "p0", source_id: "hidden" }],
      nested: { queue_position: 1, competing_mr_ids: ["mr-1"] },
    };
    expect(findForbiddenKeysDeep(value, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([
      "competing_mr_ids",
      "queue_position",
      "source_id",
    ]);
    expect(
      findForbiddenKeysDeep(
        { a: [{ b: { segment_owners: [] } }] },
        AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
      ),
    ).toEqual(["segment_owners"]);
  });
});
