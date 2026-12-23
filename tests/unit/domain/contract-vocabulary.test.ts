import { describe, expect, it } from "vitest";

import {
  CLOSE_REASON,
  ERROR_CODE,
  EVENT_TYPE,
  MR_STATUS,
  PROJECT_ROLE,
  THREAD_STATUS,
} from "@contracts/enums";

import { CloseReasons, ErrorCodes, Event, Role, Status, ThreadState } from "@server/domain";

describe("领域词汇表与 contracts/enums 逐项一致（AGENTS.md D-10）", () => {
  it("八个状态按契约顺序完整覆盖，无多余项", () => {
    expect(Object.values(Status)).toEqual([...MR_STATUS]);
  });

  it("关闭来源完整覆盖", () => {
    expect(Object.values(CloseReasons)).toEqual([...CLOSE_REASON]);
  });

  it("十七个通知事件完整覆盖", () => {
    expect(Object.values(Event)).toEqual([...EVENT_TYPE]);
  });

  it("四类角色完整覆盖", () => {
    expect(Object.values(Role)).toEqual([...PROJECT_ROLE]);
  });

  it("讨论串状态完整覆盖", () => {
    expect(Object.values(ThreadState)).toEqual([...THREAD_STATUS]);
  });

  it("十六个业务码完整覆盖", () => {
    expect(Object.values(ErrorCodes)).toEqual([...ERROR_CODE]);
  });
});
