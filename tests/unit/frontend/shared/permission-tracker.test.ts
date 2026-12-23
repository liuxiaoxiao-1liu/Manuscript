import { describe, expect, it } from "vitest";

import { createPermissionTracker } from "../../../../app/shared/api/permission";

describe("createPermissionTracker 实例隔离", () => {
  it("两个独立 tracker 互不影响", () => {
    const first = createPermissionTracker();
    const second = createPermissionTracker();

    expect(first.observe(1)).toBe(false);
    expect(second.getVersion()).toBeNull();

    expect(second.observe(8)).toBe(false);
    expect(first.getVersion()).toBe(1);

    expect(first.observe(2)).toBe(true);
    expect(first.getVersion()).toBe(2);
    expect(second.getVersion()).toBe(8);

    first.reset();
    expect(first.getVersion()).toBeNull();
    expect(second.getVersion()).toBe(8);
  });

  it("每个实例独立持有监听者，互不触发", () => {
    const first = createPermissionTracker();
    const second = createPermissionTracker();
    const firstSeen: number[] = [];
    const secondSeen: number[] = [];
    first.subscribe((version) => firstSeen.push(version));
    second.subscribe((version) => secondSeen.push(version));

    first.observe(1);
    first.observe(2);

    expect(firstSeen).toEqual([2]);
    expect(secondSeen).toEqual([]);
  });
});

describe("createPermissionTracker 版本观察", () => {
  it("首次观察只记录版本，不触发失效通知", () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    tracker.subscribe((version) => seen.push(version));

    expect(tracker.observe(3)).toBe(false);
    expect(tracker.getVersion()).toBe(3);
    expect(seen).toEqual([]);
  });

  it("版本单调变化通知一次，相同版本不重复通知", () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    const unsubscribe = tracker.subscribe((version) => seen.push(version));

    tracker.observe(4);
    expect(tracker.observe(4)).toBe(false);
    expect(tracker.observe(5)).toBe(true);
    expect(tracker.observe(5)).toBe(false);
    expect(tracker.observe(6)).toBe(true);

    expect(seen).toEqual([5, 6]);

    unsubscribe();
    expect(tracker.observe(7)).toBe(true);
    expect(seen).toEqual([5, 6]);
    expect(tracker.getVersion()).toBe(7);
  });

  it("同一监听者重复订阅只保留一份，取消后不再通知", () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    const listener = (version: number): void => {
      seen.push(version);
    };
    const unsubscribe = tracker.subscribe(listener);
    tracker.subscribe(listener);

    tracker.observe(1);
    tracker.observe(2);
    expect(seen).toEqual([2]);

    unsubscribe();
    tracker.observe(3);
    expect(seen).toEqual([2]);
  });

  it("非法值一律忽略，不清空已有版本也不通知", () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    tracker.subscribe((version) => seen.push(version));
    tracker.observe(2);

    expect(tracker.observe("3")).toBe(false);
    expect(tracker.observe(3.5)).toBe(false);
    expect(tracker.observe(Number.NaN)).toBe(false);
    expect(tracker.observe(null)).toBe(false);
    expect(tracker.observe(undefined)).toBe(false);
    expect(tracker.observe({ permission_version: 4 })).toBe(false);

    expect(tracker.getVersion()).toBe(2);
    expect(seen).toEqual([]);
  });

  it("reset 清空版本与监听者，可重新作为空实例使用", () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    tracker.subscribe((version) => seen.push(version));
    tracker.observe(1);
    tracker.observe(2);
    expect(seen).toEqual([2]);

    tracker.reset();
    expect(tracker.getVersion()).toBeNull();

    expect(tracker.observe(9)).toBe(false);
    expect(tracker.getVersion()).toBe(9);
    expect(seen).toEqual([2]);
  });
});
