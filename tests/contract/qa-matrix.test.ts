import { MR_STATUS, TRANSITION_ID } from "@contracts/enums";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { firstToken, parseTableRows, readDoc, sliceSection } from "./support/docs";

// 只解析文档，不复制业务实现：05-qa.md §4 是转移矩阵的权威来源，
// §3 是契约断言（11 项）与 §3.1 认证断言（A1–A6）、§6 是 5 条不变量的验证方式。

const TRANSITION_PATTERN = /^T\d+[a-z]?$/;

const MATRIX_ID_PATTERN = /^(T\d+[a-z]?|N\d+)$/;

const qaDoc = readDoc("05-qa.md");
const matrixBlock = sliceSection(qaDoc, "## 4. 状态转移矩阵", "## 5.");
const matrixRows = parseTableRows(matrixBlock);

const rowHead = (cells: string[]): string => (cells[0] ?? "").trim();
const matrixIds = matrixRows.map((cells) => firstToken(cells[0]));

const positiveIds = new Set<string>(matrixIds.filter((id) => TRANSITION_PATTERN.test(id)));

const negativeIds = new Set<string>(
  matrixRows
    .filter((cells) => rowHead(cells).includes("非法"))
    .map((cells) => firstToken(cells[0]))
    .filter((id) => TRANSITION_PATTERN.test(id)),
);

interface InvariantEvidence {
  id: number;
  section: "§3" | "§6";
  marker: string;
}

// 1 / 3 / 5 当前只在 05 §6 有断言项，§3 无对应行，见交付说明的文档回写建议。
const INVARIANT_EVIDENCE: readonly InvariantEvidence[] = [
  { id: 1, section: "§6", marker: "`assignee_id` 非空" },
  { id: 2, section: "§3", marker: "`self_review == true`" },
  { id: 3, section: "§6", marker: "穷举所有迁移接口" },
  { id: 4, section: "§3", marker: "`collaborator_ids` 不变" },
  { id: 5, section: "§6", marker: "移除协作者后原协作者访问" },
];

const sectionText = (section: "§3" | "§6"): string =>
  section === "§3"
    ? sliceSection(qaDoc, "## 3. 契约断言", "### 3.1 认证与会话断言")
    : sliceSection(qaDoc, "## 6. 不变量验证", "## 7.");

const contractsJson = (): { qa_transitions?: string[] } =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL("../../contracts/enums.json", import.meta.url)), "utf8"),
  ) as { qa_transitions?: string[] };

describe("05-qa.md §4 状态转移矩阵", () => {
  it("覆盖 T1–T21 + T16a 全部 22 条转移", () => {
    const missing = TRANSITION_ID.filter((id) => !positiveIds.has(id));
    expect(missing, "05-qa.md §4 矩阵缺少这些转移的正向用例行").toEqual([]);
    expect(positiveIds.size, "05-qa.md §4 的正向转移行数量应与 22 条一致").toBe(22);
  });

  it("出现契约之外的转移编号即为缺陷", () => {
    const known = new Set<string>([...TRANSITION_ID, "N1", "N2"]);
    const extra = [...new Set(matrixIds)].filter(
      (id) => TRANSITION_PATTERN.test(id) && !known.has(id),
    );
    expect(extra, "05-qa.md §4 出现契约中没有的转移编号").toEqual([]);
  });

  it("包含 T16a 行", () => {
    expect([...positiveIds], "05-qa.md §4 必须包含 T16a（单人项目成员增至 2）").toContain("T16a");
  });

  it("包含 2 个非迁移事件 N1 / N2", () => {
    for (const id of ["N1", "N2"]) {
      expect(matrixIds, `05-qa.md §4 缺少非迁移事件 ${id} 的用例行`).toContain(id);
    }
  });

  it("保留 T1 / T3 / T6 / T13 / T14 的非法路径行", () => {
    for (const id of ["T1", "T3", "T6", "T13", "T14"]) {
      expect([...negativeIds], `05-qa.md §4 缺少 ${id} 的非法路径行`).toContain(id);
    }
  });

  it("8 个状态全部出现在矩阵中", () => {
    for (const status of MR_STATUS) {
      expect(matrixBlock, `05-qa.md §4 矩阵未提及状态 ${status}`).toContain(`\`${status}\``);
    }
  });
});

describe("05-qa.md 不变量断言项", () => {
  it("不变量 1–5 各自有可定位的断言项", () => {
    for (const evidence of INVARIANT_EVIDENCE) {
      expect(
        sectionText(evidence.section),
        `不变量 ${evidence.id} 在 05-qa.md ${evidence.section} 缺少断言项「${evidence.marker}」`,
      ).toContain(evidence.marker);
    }
    expect(
      INVARIANT_EVIDENCE.map((item) => item.id),
      "不变量编号应为 1–5",
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it("§3 的契约断言逐项编号连续无缺口", () => {
    const allRows = parseTableRows(sectionText("§3"));
    const numbers = allRows
      .map((cells) => Number(firstToken(cells[0])))
      .filter((n) => Number.isInteger(n));
    expect(numbers, "05-qa.md §3 断言项编号必须从 1 开始连续递增，删除或跳号即为缺陷").toEqual(
      numbers.map((_, index) => index + 1),
    );
    expect(
      numbers.length,
      "05-qa.md §1 与 §9 声明 §3 有 11 项契约断言，表格行数不足即为缺陷",
    ).toBeGreaterThanOrEqual(11);
    expect(
      allRows.map((cells) => firstToken(cells[0])).filter((id) => /^A\d+$/.test(id)),
      "05-qa.md §3.1 的认证断言不属于 §3 主表编号，应写作 A1–A6",
    ).toHaveLength(0);
  });
});

describe("文档与 contracts 的转移清单同步", () => {
  it("contracts/enums.json 的 qa_transitions 等于 §4 解析结果", () => {
    const expected = [...new Set(matrixIds.filter((id) => MATRIX_ID_PATTERN.test(id)))].sort();
    const actual = [...(contractsJson().qa_transitions ?? [])].sort();
    expect(
      actual,
      "contracts/enums.json 的 qa_transitions 与 05-qa.md §4 不一致，需重新生成",
    ).toEqual(expected);
  });
});
