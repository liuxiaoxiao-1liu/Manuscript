import { describe, expect, it } from "vitest";

import { createCsrfTokenStore } from "../../../../app/shared/api/csrf";

describe("createCsrfTokenStore 内存令牌", () => {
  it("set / get / clear 行为一致", () => {
    const store = createCsrfTokenStore();
    expect(store.get()).toBeNull();

    store.set("csrf-1");
    expect(store.get()).toBe("csrf-1");

    store.set("csrf-2");
    expect(store.get()).toBe("csrf-2");

    store.clear();
    expect(store.get()).toBeNull();
  });

  it("空串按未设置处理，避免发出空令牌头", () => {
    const store = createCsrfTokenStore();
    store.set("csrf-1");
    store.set("");
    expect(store.get()).toBeNull();
  });

  it("两个实例互不共享", () => {
    const first = createCsrfTokenStore();
    const second = createCsrfTokenStore();

    first.set("csrf-first");
    expect(second.get()).toBeNull();

    second.set("csrf-second");
    expect(first.get()).toBe("csrf-first");

    first.clear();
    expect(first.get()).toBeNull();
    expect(second.get()).toBe("csrf-second");
  });
});
