import { MR_STATUS, TRANSITION_ID, type MrStatus, type TransitionId } from "@contracts/enums";
import { describe, expect, it } from "vitest";
import { firstToken, parseTableRows, readDoc, sliceSection } from "./support/docs";

// 状态机期望值按 05-qa.md §4 的状态转移矩阵与 02-backend.md §3 的守卫表硬编码。
// 05 §4 的「期望」列有部分行只写中文（如 T6 写「待我审」），无法稳定解析成状态对，
// 因此边集合显式硬编码，并用 §4 / 02 §3 的转移编号反查覆盖，保证文档增删转移会失败。

const TERMINAL: readonly MrStatus[] = ["merged", "closed"];

const NON_TERMINAL: readonly MrStatus[] = MR_STATUS.filter((status) => !TERMINAL.includes(status));

const T13_STATES: readonly MrStatus[] = NON_TERMINAL.filter((status) => status !== "approved_self");

interface Edge {
  id: TransitionId;
  from: MrStatus;
  to: MrStatus;
  cite: string;
}

interface Creation {
  id: TransitionId;
  to: MrStatus;
  cite: string;
}

const edgesFrom = (
  id: TransitionId,
  from: readonly MrStatus[],
  to: MrStatus,
  cite: string,
): Edge[] => from.map((status) => ({ id, from: status, to, cite }));

const CREATION: readonly Creation[] = [
  { id: "T1", to: "pending_assignment", cite: "05-qa.md §4 T1 / 02-backend.md §3 T1" },
  { id: "T2", to: "approved_self", cite: "05-qa.md §4 T2 / 02-backend.md §3 T2" },
];

const STATE_PRESERVING: readonly TransitionId[] = ["T15", "T20"];

const EDGES: readonly Edge[] = [
  {
    id: "T3",
    from: "pending_assignment",
    to: "in_review_awaiting_reviewer",
    cite: "05-qa.md §4 T3",
  },
  {
    id: "T4",
    from: "in_review_awaiting_reviewer",
    to: "pending_assignment",
    cite: "05-qa.md §4 T4",
  },
  {
    id: "T5",
    from: "in_review_awaiting_reviewer",
    to: "in_review_awaiting_author",
    cite: "05-qa.md §4 T5",
  },
  {
    id: "T6",
    from: "in_review_awaiting_author",
    to: "in_review_awaiting_reviewer",
    cite: "05-qa.md §4 T6",
  },
  {
    id: "T7",
    from: "in_review_awaiting_reviewer",
    to: "approved_pending_merge",
    cite: "05-qa.md §4 T7",
  },
  {
    id: "T7",
    from: "in_review_awaiting_reviewer",
    to: "approved_conflicted",
    cite: "05-qa.md §4 T7 分支（有交集直接落冲突）",
  },
  {
    id: "T8",
    from: "approved_pending_merge",
    to: "approved_conflicted",
    cite: "05-qa.md §4 T8",
  },
  {
    id: "T9",
    from: "approved_conflicted",
    to: "in_review_awaiting_reviewer",
    cite: "05-qa.md §4 T9",
  },
  { id: "T10", from: "approved_pending_merge", to: "merged", cite: "05-qa.md §4 T10" },
  { id: "T11", from: "approved_self", to: "merged", cite: "05-qa.md §4 T11" },
  ...edgesFrom("T12", NON_TERMINAL, "closed", "05-qa.md §4 T12（任一非终态）"),
  ...edgesFrom("T13", T13_STATES, "closed", "05-qa.md §4 T13 / T13 非法（排除自审态）"),
  ...edgesFrom(
    "T14",
    ["in_review_awaiting_reviewer", "in_review_awaiting_author"],
    "pending_assignment",
    "05-qa.md §4 T14",
  ),
  ...edgesFrom(
    "T16",
    ["approved_pending_merge", "approved_conflicted"],
    "in_review_awaiting_reviewer",
    "05-qa.md §4 T16",
  ),
  {
    id: "T16a",
    from: "approved_self",
    to: "pending_assignment",
    cite: "05-qa.md §4 T16a",
  },
  ...edgesFrom("T17", NON_TERMINAL, "closed", "05-qa.md §4 T17（发起人被移除）"),
  ...edgesFrom(
    "T18",
    ["in_review_awaiting_reviewer", "approved_pending_merge", "approved_conflicted"],
    "pending_assignment",
    "05-qa.md §4 T18 / T18 已通过",
  ),
  {
    id: "T19",
    from: "pending_assignment",
    to: "approved_self",
    cite: "05-qa.md §4 T19（成员降为 1）",
  },
  ...edgesFrom("T21", NON_TERMINAL, "closed", "05-qa.md §4 T21（其余未结全部系统关闭）"),
  {
    id: "T21",
    from: "pending_assignment",
    to: "approved_self",
    cite: "05-qa.md §4 T21（最早一条走 T19 路径）",
  },
];

const TRANSITION_PATTERN = /^T\d+[a-z]?$/;

const transitionIdsOf = (doc: "02-backend.md" | "05-qa.md"): string[] => {
  const block =
    doc === "02-backend.md"
      ? sliceSection(readDoc(doc), "## 3. 状态转移落地", "## 4.")
      : sliceSection(readDoc(doc), "## 4. 状态转移矩阵", "## 5.");
  return parseTableRows(block)
    .map((cells) => firstToken(cells[0]))
    .filter((token) => TRANSITION_PATTERN.test(token));
};

const idsInEdges = new Set<string>(EDGES.map((edge) => edge.id));

describe("状态机不变量", () => {
  it("终态 merged 与 closed 没有任何出边（不变量 3）", () => {
    for (const status of TERMINAL) {
      const outgoing = EDGES.filter((edge) => edge.from === status);
      expect(
        outgoing.map((edge) => `${edge.id}@${edge.from}`),
        `终态 ${status} 不应存在出边（01-common.md §6 不变量 3）`,
      ).toEqual([]);
    }
  });

  it("每个非终态至少有一条出边", () => {
    for (const status of NON_TERMINAL) {
      const outgoing = EDGES.filter((edge) => edge.from === status);
      expect(outgoing.length, `非终态 ${status} 没有任何出边，状态机存在死路`).toBeGreaterThan(0);
    }
  });

  it("所有边的起点与终点都属于 8 个状态", () => {
    for (const edge of EDGES) {
      expect(
        MR_STATUS,
        `${edge.id} 的起点 ${edge.from} 不在 MR_STATUS 中（${edge.cite}）`,
      ).toContain(edge.from);
      expect(MR_STATUS, `${edge.id} 的终点 ${edge.to} 不在 MR_STATUS 中（${edge.cite}）`).toContain(
        edge.to,
      );
    }
    for (const creation of CREATION) {
      expect(
        MR_STATUS,
        `${creation.id} 的落点 ${creation.to} 不在 MR_STATUS 中（${creation.cite}）`,
      ).toContain(creation.to);
    }
  });
});

describe("转移编号与契约对齐", () => {
  it("contracts 的 22 条转移编号全部被建模", () => {
    const ids = new Set<string>([
      ...EDGES.map((edge) => edge.id),
      ...CREATION.map((creation) => creation.id),
      ...STATE_PRESERVING,
    ]);
    const missing = TRANSITION_ID.filter((id) => !ids.has(id));
    expect(missing, "契约中存在未被状态机用例建模的转移编号").toEqual([]);
  });

  it("状态机没有契约之外的转移编号", () => {
    const known = new Set<string>([...TRANSITION_ID]);
    for (const creation of CREATION) {
      expect(known.has(creation.id), `建模的 ${creation.id} 不在 TRANSITION_ID 中`).toBe(true);
    }
    expect(
      [...idsInEdges].filter((id) => !known.has(id)),
      "状态机用例出现契约中不存在的转移编号",
    ).toEqual([]);
    expect(TRANSITION_ID, "TRANSITION_ID 应为 22 条").toHaveLength(22);
  });

  it("T16a 存在且为 approved_self → pending_assignment", () => {
    expect(TRANSITION_ID, "TRANSITION_ID 必须包含 T16a").toContain("T16a");
    const edge = EDGES.find((candidate) => candidate.id === "T16a");
    expect(edge, "状态机缺少 T16a（05-qa.md §4 T16a）").toBeDefined();
    expect(edge?.from, "T16a 的起点应为 approved_self").toBe("approved_self");
    expect(edge?.to, "T16a 的终点应为 pending_assignment").toBe("pending_assignment");
  });

  it("T15 与 T20 只保持状态不变，不产生边", () => {
    for (const id of STATE_PRESERVING) {
      expect(TRANSITION_ID, `TRANSITION_ID 必须包含 ${id}`).toContain(id);
      expect(idsInEdges.has(id), `${id} 不应被建模为状态迁移边（05-qa.md §4 状态不变）`).toBe(
        false,
      );
    }
  });

  it("建模的每条转移都能在 05-qa.md §4 矩阵中找到对应行", () => {
    const documented = new Set(transitionIdsOf("05-qa.md"));
    for (const id of idsInEdges) {
      expect(documented.has(id), `${id} 在 05-qa.md §4 矩阵中缺少对应行`).toBe(true);
    }
    for (const creation of CREATION) {
      expect(documented.has(creation.id), `${creation.id} 在 05-qa.md §4 矩阵中缺少对应行`).toBe(
        true,
      );
    }
  });

  it("02-backend.md §3 的转移清单与 TRANSITION_ID 一致", () => {
    expect(
      [...transitionIdsOf("02-backend.md")].sort(),
      "02-backend.md §3 的转移表与 contracts 的 TRANSITION_ID 不一致",
    ).toEqual([...TRANSITION_ID].sort());
  });
});
