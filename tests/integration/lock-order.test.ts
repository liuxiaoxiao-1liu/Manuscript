import { describe, expect, it } from "vitest";

import { LOCK_ORDER, LockOrderViolation, createLockTracker, lockRank } from "@server/repositories";

// 02 §5：锁序固定为 项目行 → MR 行 → 主干行。这条断言是死锁防线的一部分，
// 任何人调整顺序都会在这里先失败。
describe("锁序常量与取锁顺序检查（02 §5）", () => {
  it("锁序常量的顺序与 02 §5 一致", () => {
    expect([...LOCK_ORDER]).toEqual(["project", "merge_request", "main_revision"]);
    expect(lockRank("project")).toBe(0);
    expect(lockRank("merge_request")).toBe(1);
    expect(lockRank("main_revision")).toBe(2);
  });

  it("按文档顺序取锁不报错", () => {
    const tracker = createLockTracker();
    tracker.acquire("project");
    tracker.acquire("merge_request");
    tracker.acquire("main_revision");
    expect([...tracker.acquired()]).toEqual(["project", "merge_request", "main_revision"]);
  });

  it("重复取同一层锁是幂等的（合并链路会二次确认项目行）", () => {
    const tracker = createLockTracker();
    tracker.acquire("project");
    tracker.acquire("project");
    expect([...tracker.acquired()]).toEqual(["project"]);
  });

  it("反向取锁当场抛错", () => {
    const tracker = createLockTracker();
    tracker.acquire("merge_request");
    expect(() => tracker.acquire("project")).toThrow(LockOrderViolation);
  });

  it("跳层取锁允许，但不能回头", () => {
    const tracker = createLockTracker();
    tracker.acquire("main_revision");
    expect(() => tracker.acquire("merge_request")).toThrow(LockOrderViolation);
  });
});
