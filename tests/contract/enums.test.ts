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

import manifest from "../../contracts/enums.json";

// 期望值统一取自 docs/dev -> scripts/gen-contracts.py 生成的 contracts/enums.json（AGENTS.md D-10），
// 这里只验证 TS 生成物与 JSON 生成物一致，避免测试再维护一份硬编码副本。

const EXPECTED_MR_STATUS: readonly string[] = manifest.states.map((item) => item.value);
const EXPECTED_TERMINAL_STATUS: readonly string[] = ["merged", "closed"];
const EXPECTED_CLOSE_REASON: readonly string[] = manifest.close_reasons
  .map((item) => item.value)
  .filter((value) => value !== "null");
const EXPECTED_EVENT_TYPE: readonly string[] = [...manifest.event_types];
const EXPECTED_ERROR_CODE: readonly string[] = manifest.error_codes.map((item) => item.code);
const EXPECTED_TRANSITION_ID: readonly string[] = [...manifest.transitions];
const EXPECTED_PROJECT_ROLE: readonly string[] = [...manifest.roles];
const EXPECTED_THREAD_STATUS: readonly string[] = [...manifest.thread_status];
const EXPECTED_HTTP: Array<[ErrorCode, number]> = manifest.error_codes.map((item) => [
  item.code as ErrorCode,
  item.http,
]);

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
  it("状态数量与生成契约一致", () => {
    expect(MR_STATUS).toHaveLength(EXPECTED_MR_STATUS.length);
  });

  it("状态取值唯一", () => {
    expect(duplicated(MR_STATUS)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...MR_STATUS]).toEqual(EXPECTED_MR_STATUS);
  });

  it("merged 与 closed 是仅有的终态取值", () => {
    const terminals = [...MR_STATUS].filter((status) => EXPECTED_TERMINAL_STATUS.includes(status));
    expect(terminals).toEqual([...EXPECTED_TERMINAL_STATUS]);
  });
});

describe("CLOSE_REASON", () => {
  it("关闭来源数量与生成契约一致", () => {
    expect(CLOSE_REASON).toHaveLength(EXPECTED_CLOSE_REASON.length);
  });

  it("关闭来源取值唯一", () => {
    expect(duplicated(CLOSE_REASON)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...CLOSE_REASON]).toEqual(EXPECTED_CLOSE_REASON);
  });
});

describe("EVENT_TYPE", () => {
  it("事件类型数量与生成契约一致", () => {
    expect(EVENT_TYPE).toHaveLength(EXPECTED_EVENT_TYPE.length);
  });

  it("事件类型取值唯一", () => {
    expect(duplicated(EVENT_TYPE)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...EVENT_TYPE]).toEqual(EXPECTED_EVENT_TYPE);
  });
});

describe("ERROR_CODE", () => {
  it("业务码数量与生成契约一致", () => {
    expect(ERROR_CODE).toHaveLength(EXPECTED_ERROR_CODE.length);
  });

  it("业务码取值唯一", () => {
    expect(duplicated(ERROR_CODE)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...ERROR_CODE]).toEqual(EXPECTED_ERROR_CODE);
  });
});

describe("ERROR_HTTP", () => {
  it("覆盖全部业务码且无多余键", () => {
    expect(Object.keys(ERROR_HTTP).sort()).toEqual([...ERROR_CODE].sort());
    expect(Object.keys(ERROR_HTTP)).toHaveLength(ERROR_CODE.length);
  });

  it.each(EXPECTED_HTTP)("业务码 %s 的 HTTP 状态码应为 %i", (code, http) => {
    expect(ERROR_HTTP[code], `业务码 ${code} 的 HTTP 状态码与生成契约不一致`).toBe(http);
  });
});

describe("TRANSITION_ID", () => {
  it("转移数量与生成契约一致", () => {
    expect(TRANSITION_ID).toHaveLength(EXPECTED_TRANSITION_ID.length);
  });

  it("转移编号唯一", () => {
    expect(duplicated(TRANSITION_ID)).toEqual([]);
  });

  it("包含 T16a", () => {
    expect(TRANSITION_ID).toContain("T16a");
  });

  it("取值与生成契约逐项一致", () => {
    expect([...TRANSITION_ID]).toEqual(EXPECTED_TRANSITION_ID);
  });
});

describe("PROJECT_ROLE", () => {
  it("角色数量与生成契约一致且唯一", () => {
    expect(PROJECT_ROLE).toHaveLength(EXPECTED_PROJECT_ROLE.length);
    expect(duplicated(PROJECT_ROLE)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...PROJECT_ROLE]).toEqual(EXPECTED_PROJECT_ROLE);
  });
});

describe("THREAD_STATUS", () => {
  it("讨论串状态数量与生成契约一致且唯一", () => {
    expect(THREAD_STATUS).toHaveLength(EXPECTED_THREAD_STATUS.length);
    expect(duplicated(THREAD_STATUS)).toEqual([]);
  });

  it("取值与生成契约逐项一致", () => {
    expect([...THREAD_STATUS]).toEqual(EXPECTED_THREAD_STATUS);
  });
});
