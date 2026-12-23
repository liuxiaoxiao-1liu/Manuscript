import { EVENT_TYPE } from "@contracts/enums";
import { describe, expect, it } from "vitest";
import { backticked, parseTableRows, readDoc, sliceSection } from "./support/docs";

// 期望值按 01-common.md §4（permanent = true 的 7 个事件）与 02-backend.md §6（收件人与 permanent 列）
// 硬编码；同时解析文档原文做交叉校验，任一侧漂移都会失败。

const EXPECTED_PERMANENT: readonly string[] = [
  "merged",
  "closed_by_owner",
  "withdrawn_by_author",
  "closed_by_system",
  "invitation_accepted",
  "member_removed",
  "ownership_transferred",
];

const EXPECTED_NON_PERMANENT: readonly string[] = [
  "mr_created",
  "reviewer_assigned",
  "assignment_rejected",
  "changes_requested",
  "resubmitted",
  "approved",
  "conflict_detected",
  "invitation_sent",
  "collaborator_added",
  "collaborator_removed",
];

interface EventFlag {
  type: string;
  permanent: boolean;
}

const parseCommonPermanent = (): string[] => {
  const block = sliceSection(readDoc("01-common.md"), "**通知事件 `event_type`**", "## 5.");
  const line = block.split("\n").find((candidate) => candidate.includes("permanent = true"));
  if (line === undefined) {
    throw new Error("01-common.md §4 找不到 permanent = true 的声明行");
  }
  return backticked(line).filter((span) => !span.includes(" "));
};

const parseBackendFlags = (): EventFlag[] => {
  const block = sliceSection(readDoc("02-backend.md"), "## 6. 通知与 outbox", "## 7.");
  const flags: EventFlag[] = [];
  for (const cells of parseTableRows(block)) {
    const eventCell = cells[0];
    const permanentCell = cells[2];
    if (eventCell === undefined || permanentCell === undefined) {
      continue;
    }
    if (permanentCell !== "是" && permanentCell !== "否") {
      continue;
    }
    for (const type of backticked(eventCell)) {
      flags.push({ type, permanent: permanentCell === "是" });
    }
  }
  return flags;
};

const backendFlags = parseBackendFlags();

const sorted = (values: readonly string[]): string[] => [...values].sort();

const duplicated = (values: readonly string[]): string[] => {
  const seen = new Set<string>();
  const repeats: string[] = [];
  for (const value of values) {
    if (seen.has(value)) {
      repeats.push(value);
    }
    seen.add(value);
  }
  return repeats;
};

describe("事件类型与永久性", () => {
  it("EVENT_TYPE 恰好 17 个且取值唯一", () => {
    expect(EVENT_TYPE, "EVENT_TYPE 数量应与 01-common.md §4 的 17 个事件一致").toHaveLength(17);
    expect(duplicated(EVENT_TYPE), "EVENT_TYPE 存在重复事件类型").toEqual([]);
  });

  it("01-common.md §4 声明的 permanent 集合为 7 个指定事件", () => {
    expect(
      sorted(parseCommonPermanent()),
      "01-common.md §4 的 permanent = true 事件清单不符",
    ).toEqual(sorted(EXPECTED_PERMANENT));
  });

  it("02-backend.md §6 的 permanent 事件集合与 01-common.md §4 一致", () => {
    const permanent = backendFlags.filter((flag) => flag.permanent).map((flag) => flag.type);
    expect(duplicated(permanent), "02-backend.md §6 中同一事件被重复标记 permanent").toEqual([]);
    expect(
      sorted(permanent),
      "02-backend.md §6 的 permanent 标记与 01-common.md §4 不一致",
    ).toEqual(sorted(EXPECTED_PERMANENT));
  });

  it("02-backend.md §6 的非 permanent 事件集合与 01-common.md §4 一致", () => {
    const nonPermanent = backendFlags.filter((flag) => !flag.permanent).map((flag) => flag.type);
    expect(duplicated(nonPermanent), "02-backend.md §6 中同一事件被重复标记为非 permanent").toEqual(
      [],
    );
    expect(
      sorted(nonPermanent),
      "02-backend.md §6 的非 permanent 事件与 01-common.md §4 的差集结果不一致",
    ).toEqual(sorted(EXPECTED_NON_PERMANENT));
  });

  it("02-backend.md §6 的表格覆盖全部 17 个 event_type", () => {
    const documented = backendFlags.map((flag) => flag.type);
    expect(documented, "02-backend.md §6 表格行数应与 17 个事件一一对应").toHaveLength(17);
    expect(sorted(documented), "02-backend.md §6 遗漏或新增了事件类型").toEqual(sorted(EVENT_TYPE));
  });

  it("permanent 与非 permanent 两个集合互斥且并集等于 EVENT_TYPE", () => {
    const overlap = EXPECTED_PERMANENT.filter((type) => EXPECTED_NON_PERMANENT.includes(type));
    expect(overlap, "permanent 与非 permanent 集合存在交集").toEqual([]);
    expect(
      sorted([...EXPECTED_PERMANENT, ...EXPECTED_NON_PERMANENT]),
      "两个集合的并集应等于 EVENT_TYPE",
    ).toEqual(sorted(EVENT_TYPE));
  });
});
