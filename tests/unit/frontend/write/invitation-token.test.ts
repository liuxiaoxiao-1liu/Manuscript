import { afterEach, describe, expect, it, vi } from "vitest";

import { createInvitationTokenHolder } from "../../../../app/features/write/invitation-token";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("邀请明文令牌仅内存持有", () => {
  it("set / get / clear 的值为具体令牌，空串视为清空", () => {
    const holder = createInvitationTokenHolder();
    expect(holder.get()).toBeNull();
    holder.set("invite-token-abc");
    expect(holder.get()).toBe("invite-token-abc");
    holder.set("");
    expect(holder.get()).toBeNull();
    holder.set("invite-token-def");
    expect(holder.get()).toBe("invite-token-def");
    holder.clear();
    expect(holder.get()).toBeNull();
  });

  it("不同实例之间不共享令牌", () => {
    const first = createInvitationTokenHolder();
    const second = createInvitationTokenHolder();
    first.set("token-1");
    expect(first.get()).toBe("token-1");
    expect(second.get()).toBeNull();
    second.set("token-2");
    expect(first.get()).toBe("token-1");
    expect(second.get()).toBe("token-2");
  });

  it("读写令牌不触碰 localStorage / sessionStorage", () => {
    const localSetItem = vi.fn();
    const localGetItem = vi.fn();
    const sessionSetItem = vi.fn();
    const sessionGetItem = vi.fn();
    vi.stubGlobal("localStorage", {
      setItem: localSetItem,
      getItem: localGetItem,
      removeItem: vi.fn(),
    });
    vi.stubGlobal("sessionStorage", {
      setItem: sessionSetItem,
      getItem: sessionGetItem,
      removeItem: vi.fn(),
    });

    const holder = createInvitationTokenHolder();
    holder.set("secret-token");
    expect(holder.get()).toBe("secret-token");
    holder.clear();

    expect(localSetItem).not.toHaveBeenCalled();
    expect(localGetItem).not.toHaveBeenCalled();
    expect(sessionSetItem).not.toHaveBeenCalled();
    expect(sessionGetItem).not.toHaveBeenCalled();
  });
});
