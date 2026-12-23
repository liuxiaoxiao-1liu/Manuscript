import { afterEach, describe, expect, it, vi } from "vitest";

import { createCsrfTokenStore } from "../../../../app/shared/api/csrf";
import { ApiError, apiFetch } from "../../../../app/shared/api/client";
import { createPermissionTracker } from "../../../../app/shared/api/permission";
import {
  csrfTokenStore as sessionCsrfTokenStore,
  permissionTracker as sessionPermissionTracker,
} from "../../../../app/features/auth/api";
import { sendWriteRequest } from "../../../../app/features/write/write-client";

type FetchMock = ReturnType<typeof vi.fn>;

const spec = { method: "POST" as const, path: "/api/projects", body: { slug: "demo" } };

const forbidden = (requestId: string): ApiError =>
  new ApiError({ code: "forbidden", message: "无权", status: 403, requestId });

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("写请求发送层与 CSRF 重试（03-frontend §11）", () => {
  it("带 CSRF store 发送 JSON 请求，空 body 不发 body", async () => {
    const store = createCsrfTokenStore();
    store.set("csrf-1");
    const fetchJson: FetchMock = vi.fn().mockResolvedValue({ ok: true });
    const refreshSession = vi.fn();

    const result = await sendWriteRequest<{ ok: boolean }>(
      { method: "DELETE", path: "/api/projects/demo/members/u-1", body: null },
      {
        fetchJson: fetchJson as unknown as typeof apiFetch,
        csrfTokenStore: store,
        permissionTracker: createPermissionTracker(),
        refreshSession,
      },
    );

    expect(result).toEqual({ ok: true });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    const [path, init, options] = fetchJson.mock.calls[0] as [
      string,
      RequestInit,
      { csrfTokenStore: unknown; permissionTracker: unknown },
    ];
    expect(path).toBe("/api/projects/demo/members/u-1");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(options.csrfTokenStore).toBe(store);
    expect(options.permissionTracker).toBeDefined();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("本地没有 CSRF 令牌时先刷新会话再发送", async () => {
    const store = createCsrfTokenStore();
    const fetchJson: FetchMock = vi.fn().mockResolvedValue("created");
    const refreshSession = vi.fn(async () => {
      store.set("csrf-fresh");
    });

    await sendWriteRequest(spec, {
      fetchJson: fetchJson as unknown as typeof apiFetch,
      csrfTokenStore: store,
      permissionTracker: createPermissionTracker(),
      refreshSession,
    });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe("csrf-fresh");
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it("遇到 403 重新取会话令牌并重试一次，仍失败才抛出", async () => {
    const store = createCsrfTokenStore();
    store.set("csrf-old");
    const fetchJson: FetchMock = vi
      .fn()
      .mockRejectedValueOnce(forbidden("req-1"))
      .mockResolvedValueOnce({ ok: true });
    const refreshSession = vi.fn(async () => {
      store.set("csrf-new");
    });

    await expect(
      sendWriteRequest(spec, {
        fetchJson: fetchJson as unknown as typeof apiFetch,
        csrfTokenStore: store,
        permissionTracker: createPermissionTracker(),
        refreshSession,
      }),
    ).resolves.toEqual({ ok: true });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledTimes(2);

    const retryFetch: FetchMock = vi.fn().mockRejectedValue(forbidden("req-2"));
    const retryRefresh = vi.fn();
    const error = await sendWriteRequest(spec, {
      fetchJson: retryFetch as unknown as typeof apiFetch,
      csrfTokenStore: store,
      permissionTracker: createPermissionTracker(),
      refreshSession: retryRefresh,
    }).then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("forbidden");
    expect(retryFetch).toHaveBeenCalledTimes(2);
    expect(retryRefresh).toHaveBeenCalledTimes(1);
  });

  it("非 403 错误不刷新会话也不重试", async () => {
    const store = createCsrfTokenStore();
    store.set("csrf-1");
    const invalid = new ApiError({
      code: "invalid_request",
      message: "参数不合规",
      status: 400,
      requestId: "req-400",
    });
    const fetchJson: FetchMock = vi.fn().mockRejectedValue(invalid);
    const refreshSession = vi.fn();

    await expect(
      sendWriteRequest(spec, {
        fetchJson: fetchJson as unknown as typeof apiFetch,
        csrfTokenStore: store,
        permissionTracker: createPermissionTracker(),
        refreshSession,
      }),
    ).rejects.toBe(invalid);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(refreshSession).not.toHaveBeenCalled();
  });
});

describe("写响应 permission_version 接线（03-frontend §6）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("写入响应带回新的 permission_version 时触发 tracker 订阅", async () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    tracker.subscribe((version) => seen.push(version));
    const fetchMock: FetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ project_id: "p1", permission_version: 2 }))
      .mockResolvedValueOnce(jsonResponse({ project_id: "p2", permission_version: 3 }));
    vi.stubGlobal("fetch", fetchMock);
    const store = createCsrfTokenStore();
    store.set("csrf-1");
    const deps = {
      fetchJson: apiFetch,
      csrfTokenStore: store,
      permissionTracker: tracker,
      refreshSession: vi.fn(),
    };

    await sendWriteRequest(spec, deps);
    expect(tracker.getVersion()).toBe(2);
    expect(seen).toEqual([]);

    await sendWriteRequest(spec, deps);
    expect(tracker.getVersion()).toBe(3);
    expect(seen).toEqual([3]);
  });

  it("默认依赖使用 auth 模块导出的会话级 tracker", async () => {
    sessionPermissionTracker.reset();
    sessionCsrfTokenStore.set("csrf-1");
    const seen: number[] = [];
    sessionPermissionTracker.subscribe((version) => seen.push(version));
    const fetchMock: FetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ project_id: "p1", permission_version: 10 }))
      .mockResolvedValueOnce(jsonResponse({ project_id: "p2", permission_version: 11 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendWriteRequest(spec);
    await sendWriteRequest(spec);

    expect(sessionPermissionTracker.getVersion()).toBe(11);
    expect(seen).toEqual([11]);
  });
});
