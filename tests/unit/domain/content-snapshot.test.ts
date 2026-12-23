import { describe, expect, it } from "vitest";

import {
  EMPTY_CONTENT_HASH,
  InvalidSnapshotError,
  aggregateContentHash,
  buildBranchSnapshot,
  buildMergedSnapshot,
  computeChangedSets,
  computeContentHash,
  computeContentHash as hash,
  contentKey,
  normalizeContent,
} from "@server/domain";
import type { ContentSnapshot } from "@server/domain";

import { makeContentParagraph, makeContentSnapshot } from "../../factories";
import type { ContentParagraphOptions } from "../../factories";

/** 正文段落与 tombstone 各一个简写，夹具只描述与本用例相关的字段（07 §10）。 */
const p = (paragraphId: string, content: string): ContentParagraphOptions => ({
  paragraphId,
  content,
});
const dead = (paragraphId: string): ContentParagraphOptions => ({ paragraphId, isTombstone: true });
const snap = (...paragraphs: readonly ContentParagraphOptions[]): ContentSnapshot =>
  makeContentSnapshot(paragraphs);

/** 压成 `[position, paragraphId, content, isTombstone]`，断言具体顺序与值。 */
const shape = (
  snapshot: ContentSnapshot,
): readonly (readonly [number, string, string, boolean])[] =>
  snapshot.entries.map(
    (entry) => [entry.position, entry.paragraphId, entry.content, entry.isTombstone] as const,
  );

const idsOf = (snapshot: ContentSnapshot): readonly string[] =>
  snapshot.entries.map((entry) => entry.paragraphId);

const positionsOf = (snapshot: ContentSnapshot): readonly number[] =>
  snapshot.entries.map((entry) => entry.position);

describe("02 §2.1.3 归一化与内容哈希", () => {
  it("CRLF 与 CR 统一为 LF，其余空白与 Unicode 原样保留", () => {
    expect(normalizeContent("第一段\r\n第二段\r第三段\n第四段")).toBe(
      "第一段\n第二段\n第三段\n第四段",
    );
    expect(normalizeContent("  首尾空白 \t ")).toBe("  首尾空白 \t ");
    expect(normalizeContent("e\u0301")).not.toBe(normalizeContent("\u00e9"));
  });

  it("sha256 固定向量：空串、ASCII、中文", () => {
    expect(computeContentHash("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(EMPTY_CONTENT_HASH).toBe(computeContentHash(""));
    expect(computeContentHash("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(computeContentHash("甲")).toBe(
      "33e3580c093111e1c4cac922872c40371f7896bb3fa4e23be5840bd1834fc622",
    );
  });

  it("CRLF / CR 与 LF 得到同一哈希，且输出为 64 位小写 hex", () => {
    const lf = computeContentHash("第一段\n第二段");
    expect(lf).toBe("3e99e7e843e51d0675fa6ddeb661061824b42b4d27e15cdb30e2cee453bc7e37");
    expect(computeContentHash("第一段\r\n第二段")).toBe(lf);
    expect(computeContentHash("第一段\r第二段")).toBe(lf);
    expect(lf).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("02 §2.1.3 / §2.1.7 冲突键与聚合哈希", () => {
  it("键是 (isTombstone, contentHash) 二元组，缺失段落取 tombstone 键", () => {
    expect(contentKey(undefined)).toEqual([true, EMPTY_CONTENT_HASH]);
    expect(contentKey(makeContentParagraph(dead("p1"), 0))).toEqual([true, EMPTY_CONTENT_HASH]);
    expect(contentKey(makeContentParagraph(p("p1", "甲"), 0))).toEqual([false, hash("甲")]);
  });

  it("空快照的聚合哈希等于空串哈希", () => {
    expect(aggregateContentHash({ entries: [] })).toBe(EMPTY_CONTENT_HASH);
  });

  it("按 position 升序拼 `paragraphId:isTombstone:contentHash` 后取 SHA-256", () => {
    const snapshot = snap(p("p1", "甲"), dead("p2"));
    const expected = "069340072e32b9f7697f33e9af5638b6faf5c5e3f22011548bae6aa5a49cce50";
    expect(aggregateContentHash(snapshot)).toBe(expected);
    // 数组顺序不影响结果：聚合只认 position。
    expect(aggregateContentHash({ entries: [...snapshot.entries].reverse() })).toBe(expected);
  });

  it("对 position 顺序敏感：同样两行互换位置后哈希不同", () => {
    const swapped: ContentSnapshot = {
      entries: [makeContentParagraph(p("p1", "甲"), 1), makeContentParagraph(dead("p2"), 0)],
    };
    expect(aggregateContentHash(swapped)).toBe(
      "f72d75df7a6e40759eb31722513fcaef74a0ba6eff301e5b279e504fc0eef961",
    );
  });

  it("对 paragraphId 敏感", () => {
    const renamed: ContentSnapshot = {
      entries: [makeContentParagraph(p("q1", "甲"), 0), makeContentParagraph(dead("p2"), 1)],
    };
    expect(aggregateContentHash(renamed)).toBe(
      "125e48b68d394d5df440c307c5d28a3c4e1fff20f2605ec674dbad565665f046",
    );
  });

  it("对 isTombstone 敏感：删除与空正文哈希不同", () => {
    const emptyBody = snap(p("p1", ""));
    const tombstone = snap(dead("p1"));
    // 两行 contentHash 相同，仅 isTombstone 不同，这正是二元组存在的理由（02 §2.1.3）。
    expect(emptyBody.entries[0]?.contentHash).toBe(tombstone.entries[0]?.contentHash);
    expect(aggregateContentHash(emptyBody)).toBe(
      "d9ed56e22ae5647734a29c3cef151c2e271de999c46001bf528e36b7865cfed2",
    );
    expect(aggregateContentHash(tombstone)).toBe(
      "f2a16e0df50039cd8733caab81a8bfa77add14ad17cffdf205e757d225f3f17c",
    );
  });
});

describe("02 §2.1.7 变更集", () => {
  const base = snap(p("p1", "甲"), p("p2", "乙"));

  it("无变更：两侧变更集都为空", () => {
    expect(computeChangedSets({ base, current: base, head: base })).toEqual({
      mainChangedParagraphIds: [],
      branchChangedParagraphIds: [],
    });
  });

  it("仅分支变更：只进 branchChangedParagraphIds（05 §3.2 C5 不冲突）", () => {
    const sets = computeChangedSets({
      base,
      current: base,
      head: snap(p("p1", "甲分支"), p("p2", "乙")),
    });
    expect(sets.mainChangedParagraphIds).toEqual([]);
    expect(sets.branchChangedParagraphIds).toEqual(["p1"]);
  });

  it("仅主干变更：只进 mainChangedParagraphIds", () => {
    const sets = computeChangedSets({
      base,
      current: snap(p("p1", "甲主干"), p("p2", "乙")),
      head: base,
    });
    expect(sets.mainChangedParagraphIds).toEqual(["p1"]);
    expect(sets.branchChangedParagraphIds).toEqual([]);
  });

  it("同段落双侧变更：两个集合都含该 ID（05 §3.2 C5 冲突）", () => {
    const sets = computeChangedSets({
      base,
      current: snap(p("p1", "甲主干"), p("p2", "乙")),
      head: snap(p("p1", "甲分支"), p("p2", "乙")),
    });
    expect(sets.mainChangedParagraphIds).toEqual(["p1"]);
    expect(sets.branchChangedParagraphIds).toEqual(["p1"]);
    expect(
      sets.mainChangedParagraphIds.filter((id) => sets.branchChangedParagraphIds.includes(id)),
    ).toEqual(["p1"]);
  });

  it("缺失视为 tombstone：主干删除计入 mainChanged，分支不动则为空", () => {
    const sets = computeChangedSets({ base, current: snap(p("p1", "甲")), head: base });
    expect(sets.mainChangedParagraphIds).toEqual(["p2"]);
    expect(sets.branchChangedParagraphIds).toEqual([]);
  });

  it("缺失视为 tombstone：分支删除计入 branchChanged", () => {
    const sets = computeChangedSets({ base, current: base, head: snap(p("p1", "甲")) });
    expect(sets.mainChangedParagraphIds).toEqual([]);
    expect(sets.branchChangedParagraphIds).toEqual(["p2"]);
  });

  it("主干删除 + 分支改同段落 → 交集为该段落（05 §3.2 C5）", () => {
    const sets = computeChangedSets({
      base: snap(p("p1", "甲")),
      current: { entries: [] },
      head: snap(p("p1", "甲分支")),
    });
    expect(sets.mainChangedParagraphIds).toEqual(["p1"]);
    expect(sets.branchChangedParagraphIds).toEqual(["p1"]);
  });

  it("结果按 paragraphId 升序去重", () => {
    const three = snap(p("p1", "甲"), p("p2", "乙"), p("p3", "丙"));
    const sets = computeChangedSets({
      base: three,
      current: three,
      head: snap(p("p3", "丙分支"), p("p2", "乙"), p("p1", "甲分支")),
    });
    expect(sets.branchChangedParagraphIds).toEqual(["p1", "p3"]);
    expect(sets.mainChangedParagraphIds).toEqual([]);
  });
});

describe("02 §2.1.4 分支快照构建", () => {
  it("按 position 重排数组并输出 0 起连续的顺序", () => {
    const snapshot = buildBranchSnapshot([
      makeContentParagraph(p("p3", "丙"), 2),
      makeContentParagraph(p("p1", "甲"), 0),
      makeContentParagraph(p("p2", "乙"), 1),
    ]);
    expect(shape(snapshot)).toEqual([
      [0, "p1", "甲", false],
      [1, "p2", "乙", false],
      [2, "p3", "丙", false],
    ]);
    expect(positionsOf(snapshot)).toEqual([0, 1, 2]);
  });
});

describe("02 §2.1.1 / §2.1.4 非法快照一律抛错", () => {
  it("position 空洞", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph(p("p1", "甲"), 0),
        makeContentParagraph(p("p2", "乙"), 2),
      ]),
    ).toThrow(InvalidSnapshotError);
  });

  it("position 重复", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph(p("p1", "甲"), 0),
        makeContentParagraph(p("p2", "乙"), 0),
      ]),
    ).toThrow(/position 重复/);
  });

  it("paragraphId 重复", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph(p("p1", "甲"), 0),
        makeContentParagraph(p("p1", "乙"), 1),
      ]),
    ).toThrow(/paragraphId 重复/);
  });

  it("tombstone 带内容", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph({ paragraphId: "p1", isTombstone: true, content: "残留" }, 0),
      ]),
    ).toThrow(/tombstone 段落 content 必须为空串：p1/);
  });

  it("tombstone 的 contentHash 不是空串哈希", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph({ paragraphId: "p1", isTombstone: true, contentHash: hash("x") }, 0),
      ]),
    ).toThrow(InvalidSnapshotError);
  });

  it("contentHash 与 content 不一致", () => {
    expect(() =>
      buildBranchSnapshot([
        makeContentParagraph({ paragraphId: "p1", content: "甲", contentHash: hash("乙") }, 0),
      ]),
    ).toThrow(InvalidSnapshotError);
  });

  it("负 position", () => {
    expect(() => buildBranchSnapshot([makeContentParagraph(p("p1", "甲"), -1)])).toThrow(
      /position 必须是非负整数：p1/,
    );
  });

  it("聚合哈希同样校验结构", () => {
    expect(() =>
      aggregateContentHash({
        entries: [makeContentParagraph(p("p1", "甲"), 0), makeContentParagraph(p("p2", "乙"), 2)],
      }),
    ).toThrow(InvalidSnapshotError);
  });

  it("InvalidSnapshotError 是 TypeError，不映射业务码", () => {
    expect(new InvalidSnapshotError("x")).toBeInstanceOf(TypeError);
  });
});

describe("02 §2.1.5 合并结果快照", () => {
  it("分支改内容生效，顺序取 head 骨架", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const merged = buildMergedSnapshot({
      base,
      current: base,
      head: snap(p("p2", "乙分支"), p("p1", "甲")),
    });
    expect(shape(merged)).toEqual([
      [0, "p2", "乙分支", false],
      [1, "p1", "甲", false],
    ]);
    expect(positionsOf(merged)).toEqual([0, 1]);
  });

  it("分支未改、主干推进：取 current，不回滚", () => {
    const base = snap(p("p1", "甲"));
    const merged = buildMergedSnapshot({ base, current: snap(p("p1", "甲主干")), head: base });
    expect(shape(merged)).toEqual([[0, "p1", "甲主干", false]]);
  });

  it("主干新增段落按 current 中最近的 head 锚点插入", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const current = snap(p("p1", "甲"), p("px", "主干新增"), p("p2", "乙"));
    expect(shape(buildMergedSnapshot({ base, current, head: base }))).toEqual([
      [0, "p1", "甲", false],
      [1, "px", "主干新增", false],
      [2, "p2", "乙", false],
    ]);
  });

  it("主干新增无锚点时置顶", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const current = snap(p("px", "无锚点"), p("p1", "甲"), p("p2", "乙"));
    const merged = buildMergedSnapshot({ base, current, head: base });
    expect(shape(merged)).toEqual([
      [0, "px", "无锚点", false],
      [1, "p1", "甲", false],
      [2, "p2", "乙", false],
    ]);
    expect(positionsOf(merged)).toEqual([0, 1, 2]);
  });

  it("同一锚点多条按 current 的 position 升序插入", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const current = snap(p("p1", "甲"), p("px", "先"), p("py", "后"), p("p2", "乙"));
    expect(idsOf(buildMergedSnapshot({ base, current, head: base }))).toEqual([
      "p1",
      "px",
      "py",
      "p2",
    ]);
  });

  it("head 删除段落保留 tombstone 行且 content 为空串", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const merged = buildMergedSnapshot({
      base,
      current: base,
      head: snap(p("p1", "甲"), dead("p2")),
    });
    expect(shape(merged)).toEqual([
      [0, "p1", "甲", false],
      [1, "p2", "", true],
    ]);
    expect(merged.entries[1]?.contentHash).toBe(EMPTY_CONTENT_HASH);
  });

  it("主干删除在合并结果中同样保留 tombstone", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const merged = buildMergedSnapshot({
      base,
      current: snap(p("p1", "甲"), dead("p2")),
      head: base,
    });
    expect(shape(merged)).toEqual([
      [0, "p1", "甲", false],
      [1, "p2", "", true],
    ]);
  });

  it("分支新增段落随 head 骨架带出", () => {
    const base = snap(p("p1", "甲"));
    const merged = buildMergedSnapshot({
      base,
      current: base,
      head: snap(p("p1", "甲"), p("pnew", "分支新增")),
    });
    expect(shape(merged)).toEqual([
      [0, "p1", "甲", false],
      [1, "pnew", "分支新增", false],
    ]);
  });

  it("合并结果的段落 ID 集合包含 current 全量（05 §3.2 C1 只增不减）", () => {
    const base = snap(p("p1", "甲"));
    const current = snap(p("p1", "甲"), p("p2", "乙"));
    const merged = buildMergedSnapshot({ base, current, head: base });
    const mergedIds = new Set(idsOf(merged));
    expect(idsOf(current).every((id) => mergedIds.has(id))).toBe(true);
    expect(positionsOf(merged)).toEqual([0, 1]);
  });

  it("同一输入幂等：重复调用结果一致，回灌 current / head 仍不变", () => {
    const base = snap(p("p1", "甲"), p("p2", "乙"));
    const current = snap(p("px", "无锚点"), p("p1", "甲主干"), p("p2", "乙"));
    const head = snap(p("p1", "甲分支"), p("p2", "乙"));
    const first = buildMergedSnapshot({ base, current, head });
    expect(buildMergedSnapshot({ base, current, head })).toEqual(first);
    expect(buildMergedSnapshot({ base, current: first, head: first })).toEqual(first);
  });
});
