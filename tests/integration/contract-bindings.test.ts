import { describe, expect, it } from "vitest";

import { ERROR_HTTP, MR_STATUS_META } from "@contracts/enums";
import {
  ALL_STATUSES,
  CONFLICT_DETECTED,
  INVALID_TRANSITION,
  MAIN_ADVANCED,
  MERGED,
  CLOSED,
  NOT_FOUND,
  TERMINAL_STATUSES,
} from "@server/repositories";

// 仓储靠一处分组绑定拿到枚举值（D-10：不手写第二份）。绑定一旦错位，
// 这里用 contracts 的 HTTP 映射与状态说明做交叉验证，会立即失败。
describe("仓储层契约绑定自检", () => {
  it("四个错误码绑定到 01 §8 对应的 HTTP 状态", () => {
    expect(ERROR_HTTP[NOT_FOUND]).toBe(404);
    expect(ERROR_HTTP[INVALID_TRANSITION]).toBe(409);
    expect(ERROR_HTTP[MAIN_ADVANCED]).toBe(409);
    expect(ERROR_HTTP[CONFLICT_DETECTED]).toBe(409);
    expect(new Set([NOT_FOUND, INVALID_TRANSITION, MAIN_ADVANCED, CONFLICT_DETECTED]).size).toBe(4);
  });

  it("终态集合等于契约中标注为终态的状态", () => {
    const contractTerminal = MR_STATUS_META.filter((meta) => meta.desc.startsWith("终态")).map(
      (meta) => meta.value,
    );
    expect([...TERMINAL_STATUSES]).toEqual(contractTerminal);
    expect([...TERMINAL_STATUSES]).toEqual([MERGED, CLOSED]);
    expect(ALL_STATUSES).toHaveLength(8);
  });
});
