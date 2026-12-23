import {
  CLOSE_REASON,
  ERROR_CODE,
  ERROR_HTTP,
  EVENT_TYPE,
  MR_STATUS,
  PROJECT_ROLE,
  THREAD_STATUS,
  TRANSITION_ID,
  type ErrorCode,
} from "@contracts/enums";
import { describe, expect, it } from "vitest";

// 期望值按 01-common.md §4（状态 / 关闭来源 / 事件）、§8（错误码与 HTTP）、
// 02-backend.md §1（22 条转移）逐项硬编码，不从被测常量反推，保证契约漂移必然失败。

const EXPECTED_MR_STATUS: readonly string[] = [
  "pending_assignment",
  "in_review_awaiting_reviewer",
  "in_review_awaiting_author",
  "approved_pending_merge",
  "approved_conflicted",
  "approved_self",
  "merged",
  "closed",
];

const EXPECTED_TERMINAL_STATUS: readonly string[] = ["merged", "closed"];

const EXPECTED_CLOSE_REASON: readonly string[] = [
  "owner_closed",
  "author_withdrawn",
  "system_closed",
];

const EXPECTED_EVENT_TYPE: readonly string[] = [
  "mr_created",
  "reviewer_assigned",
  "assignment_rejected",
  "changes_requested",
  "resubmitted",
  "approved",
  "conflict_detected",
  "merged",
  "closed_by_owner",
  "withdrawn_by_author",
  "closed_by_system",
  "invitation_sent",
  "invitation_accepted",
  "member_removed",
  "ownership_transferred",
  "collaborator_added",
  "collaborator_removed",
];

const EXPECTED_ERROR_CODE: readonly string[] = [
  "not_found",
  "forbidden",
  "missing_revision",
  "main_advanced",
  "conflict_detected",
  "self_review_no_longer_valid",
  "assignee_invalid",
  "invite_role_invalid",
  "page_size_exceeded",
  "invalid_cursor",
  "invite_invalid",
  "project_archived",
  "invalid_transition",
  "transfer_target_invalid",
  "active_mr_exists",
  "collaborator_invalid",
  "invalid_request",
  "unauthenticated",
  "invalid_credentials",
  "rate_limited",
];

const EXPECTED_TRANSITION_ID: readonly string[] = [
  "T1",
  "T2",
  "T3",
  "T4",
  "T5",
  "T6",
  "T7",
  "T8",
  "T9",
  "T10",
  "T11",
  "T12",
  "T13",
  "T14",
  "T15",
  "T16",
  "T16a",
  "T17",
  "T18",
  "T19",
  "T20",
  "T21",
];

const EXPECTED_PROJECT_ROLE: readonly string[] = ["OWNER", "AUTHOR", "REVIEWER", "READER"];

const EXPECTED_THREAD_STATUS: readonly string[] = ["open", "resolved"];

const EXPECTED_HTTP: Array<[ErrorCode, number]> = [
  ["not_found", 404],
  ["forbidden", 403],
  ["missing_revision", 400],
  ["main_advanced", 409],
  ["conflict_detected", 409],
  ["self_review_no_longer_valid", 409],
  ["assignee_invalid", 400],
  ["invite_role_invalid", 400],
  ["page_size_exceeded", 400],
  ["invalid_cursor", 400],
  ["invite_invalid", 410],
  ["project_archived", 410],
  ["invalid_transition", 409],
  ["transfer_target_invalid", 400],
  ["active_mr_exists", 409],
  ["collaborator_invalid", 400],
  ["invalid_request", 400],
  ["unauthenticated", 401],
  ["invalid_credentials", 401],
  ["rate_limited", 429],
];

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

describe("MR_STATUS", () => {
  it("恰好 8 个状态", () => {
    expect(MR_STATUS, "MR_STATUS 数量应与 01-common.md §4 的 8 个状态一致").toHaveLength(8);
  });

  it("8 个状态取值唯一", () => {
    expect(duplicated(MR_STATUS), "MR_STATUS 存在重复状态值").toEqual([]);
  });

  it("取值与 01-common.md §4 逐项一致", () => {
    expect([...MR_STATUS], "MR_STATUS 与 01-common.md §4 的状态表不一致").toEqual([
      ...EXPECTED_MR_STATUS,
    ]);
  });

  it("merged 与 closed 是仅有的终态取值", () => {
    const terminals = [...MR_STATUS].filter((status) => EXPECTED_TERMINAL_STATUS.includes(status));
    expect(terminals, "01-common.md §6 不变量 3 只允许 merged 与 closed 为终态").toEqual([
      ...EXPECTED_TERMINAL_STATUS,
    ]);
  });
});

describe("CLOSE_REASON", () => {
  it("恰好 3 个关闭来源", () => {
    expect(CLOSE_REASON, "CLOSE_REASON 数量应与 01-common.md §4 的 3 个关闭来源一致").toHaveLength(
      3,
    );
  });

  it("取值唯一", () => {
    expect(duplicated(CLOSE_REASON), "CLOSE_REASON 存在重复关闭来源").toEqual([]);
  });

  it("取值与 01-common.md §4 逐项一致", () => {
    expect([...CLOSE_REASON], "CLOSE_REASON 与 01-common.md §4 的关闭来源表不一致").toEqual([
      ...EXPECTED_CLOSE_REASON,
    ]);
  });
});

describe("EVENT_TYPE", () => {
  it("恰好 17 个事件类型", () => {
    expect(EVENT_TYPE, "EVENT_TYPE 数量应与 01-common.md §4 的 17 个事件一致").toHaveLength(17);
  });

  it("取值唯一", () => {
    expect(duplicated(EVENT_TYPE), "EVENT_TYPE 存在重复事件类型").toEqual([]);
  });

  it("取值与 01-common.md §4 逐项一致", () => {
    expect([...EVENT_TYPE], "EVENT_TYPE 与 01-common.md §4 的事件清单不一致").toEqual([
      ...EXPECTED_EVENT_TYPE,
    ]);
  });
});

describe("ERROR_CODE", () => {
  it("恰好 20 个业务码", () => {
    expect(ERROR_CODE, "ERROR_CODE 数量应与 01-common.md §8 的 20 个业务码一致").toHaveLength(20);
  });

  it("取值唯一", () => {
    expect(duplicated(ERROR_CODE), "ERROR_CODE 存在重复业务码").toEqual([]);
  });

  it("取值与 01-common.md §8 逐项一致", () => {
    expect([...ERROR_CODE], "ERROR_CODE 与 01-common.md §8 的错误码表不一致").toEqual([
      ...EXPECTED_ERROR_CODE,
    ]);
  });
});

describe("ERROR_HTTP", () => {
  it("覆盖全部 20 个业务码且无多余键", () => {
    expect(Object.keys(ERROR_HTTP).sort(), "ERROR_HTTP 的键集应等于 ERROR_CODE").toEqual(
      [...ERROR_CODE].sort(),
    );
    expect(Object.keys(ERROR_HTTP), "ERROR_HTTP 键数量应为 20").toHaveLength(20);
  });

  it.each(EXPECTED_HTTP)("业务码 %s 的 HTTP 状态码应为 %i", (code, http) => {
    expect(ERROR_HTTP[code], `业务码 ${code} 的 HTTP 状态码与 01-common.md §8 不一致`).toBe(http);
  });
});

describe("TRANSITION_ID", () => {
  it("恰好 22 条转移", () => {
    expect(TRANSITION_ID, "TRANSITION_ID 数量应与 02-backend.md §1 的 22 条转移一致").toHaveLength(
      22,
    );
  });

  it("22 条转移编号唯一", () => {
    expect(duplicated(TRANSITION_ID), "TRANSITION_ID 存在重复转移编号").toEqual([]);
  });

  it("包含 T16a", () => {
    expect(TRANSITION_ID, "TRANSITION_ID 必须包含 T16a（02-backend.md §3）").toContain("T16a");
  });

  it("取值与 02-backend.md §1 逐项一致", () => {
    expect([...TRANSITION_ID], "TRANSITION_ID 与 T1–T21 + T16a 的清单不一致").toEqual([
      ...EXPECTED_TRANSITION_ID,
    ]);
  });
});

describe("PROJECT_ROLE", () => {
  it("恰好 4 个角色且唯一", () => {
    expect(PROJECT_ROLE, "PROJECT_ROLE 数量应与 01-common.md §2 的 4 个角色一致").toHaveLength(4);
    expect(duplicated(PROJECT_ROLE), "PROJECT_ROLE 存在重复角色").toEqual([]);
  });

  it("取值与 01-common.md §2 逐项一致", () => {
    expect([...PROJECT_ROLE], "PROJECT_ROLE 与 01-common.md §2 的角色清单不一致").toEqual([
      ...EXPECTED_PROJECT_ROLE,
    ]);
  });
});

describe("THREAD_STATUS", () => {
  it("恰好 2 个讨论串状态且唯一", () => {
    expect(
      THREAD_STATUS,
      "THREAD_STATUS 数量应与 02-backend.md §2 的 open / resolved 一致",
    ).toHaveLength(2);
    expect(duplicated(THREAD_STATUS), "THREAD_STATUS 存在重复状态").toEqual([]);
  });

  it("取值与 02-backend.md §2 逐项一致", () => {
    expect([...THREAD_STATUS], "THREAD_STATUS 与 02-backend.md §2 的定义不一致").toEqual([
      ...EXPECTED_THREAD_STATUS,
    ]);
  });
});
