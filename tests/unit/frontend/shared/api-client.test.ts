import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  apiFetch,
  CSRF_TOKEN_HEADER,
  fetchList,
} from "../../../../app/shared/api/client";
import { createCsrfTokenStore } from "../../../../app/shared/api/csrf";
import { createPermissionTracker } from "../../../../app/shared/api/permission";
import type { ListEnvelope, NotificationItem } from "../../../../app/shared/api/types";

type FetchMock = ReturnType<typeof vi.fn>;

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
}

function firstCall(fetchMock: FetchMock): [string, RequestInit] {
  const call = fetchMock.mock.calls[0];
  expect(call).toBeDefined();
  return call as [string, RequestInit];
}

async function captureError(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

let fetchMock: FetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiFetch 请求构造", () => {
  it("同源、带凭据、不缓存，并透传 X-Request-Id", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const result = await apiFetch<{ ok: boolean }>("/api/ping", {
      headers: { "X-Request-Id": "client-req-9" },
    });

    expect(result).toEqual({ ok: true });
    const [path, init] = firstCall(fetchMock);
    expect(path).toBe("/api/ping");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    const headers = new Headers(init.headers);
    expect(headers.get("X-Request-Id")).toBe("client-req-9");
    expect(headers.get("Accept")).toBe("application/json");
  });

  it("调用方没给请求号时本地生成并透传", async () => {
    fetchMock.mockResolvedValue(jsonResponse(null));
    await apiFetch("/api/ping");
    const [, init] = firstCall(fetchMock);
    const requestId = new Headers(init.headers).get("X-Request-Id");
    expect(typeof requestId).toBe("string");
    expect(requestId?.length).toBeGreaterThan(7);
  });

  it("字符串 body 默认按 JSON 发送", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await apiFetch("/api/mrs/1/merge", { method: "POST", body: JSON.stringify({ a: 1 }) });
    const [, init] = firstCall(fetchMock);
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });

  it("204 无正文时返回 undefined", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiFetch("/api/ping")).resolves.toBeUndefined();
  });
});

describe("apiFetch 错误归一化", () => {
  it("契约信封转成 ApiError，字段逐项对齐", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "main_advanced",
            message: "主干已更新，请刷新后重试",
            requestId: "srv-req-2",
            status: "approved_pending_merge",
            current_main_revision_token: "tok-new",
          },
        },
        { status: 409 },
      ),
    );

    const error = await captureError(apiFetch("/api/mrs/1/merge", { method: "POST" }));
    expect(error.name).toBe("ApiError");
    expect(error.code).toBe("main_advanced");
    expect(error.status).toBe(409);
    expect(error.requestId).toBe("srv-req-2");
    expect(error.message).toBe("主干已更新，请刷新后重试");
    expect(error.currentMainRevisionToken).toBe("tok-new");
  });

  it("没有 current_main_revision_token 时该字段不存在", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { code: "forbidden", message: "无权操作", requestId: "srv-req-3" } },
        { status: 403 },
      ),
    );
    const error = await captureError(apiFetch("/api/x", { method: "POST" }));
    expect(error.code).toBe("forbidden");
    expect(error.status).toBe(403);
    expect(error.currentMainRevisionToken).toBeUndefined();
  });

  it("404 非信封响应归一化为 not_found，并沿用请求号", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    const error = await captureError(
      apiFetch("/api/mrs/missing", { headers: { "X-Request-Id": "client-404" } }),
    );
    expect(error.code).toBe("not_found");
    expect(error.status).toBe(404);
    expect(error.requestId).toBe("client-404");
    expect(error.message).toBe("请求失败，请稍后重试");
  });

  it("非信封 5xx 不伪装成 404，落在原位提示策略上", async () => {
    fetchMock.mockResolvedValue(new Response("<html>oops</html>", { status: 500 }));
    const error = await captureError(
      apiFetch("/api/x", { headers: { "X-Request-Id": "client-500" } }),
    );
    expect(error.code).toBe("forbidden");
    expect(error.status).toBe(500);
    expect(error.requestId).toBe("client-500");
  });

  it("网络异常归一化为 status 0 并保留原始 cause", async () => {
    const cause = new Error("ECONNRESET");
    fetchMock.mockRejectedValue(cause);
    const error = await captureError(
      apiFetch("/api/x", { headers: { "X-Request-Id": "client-net" } }),
    );
    expect(error.code).toBe("forbidden");
    expect(error.status).toBe(0);
    expect(error.requestId).toBe("client-net");
    expect(error.message).toBe("网络异常，请稍后重试");
    expect(error.cause).toBe(cause);
  });
});

describe("CSRF 头与认证失败", () => {
  it("写请求带 X-CSRF-Token，值与 store 一致", async () => {
    const csrfTokenStore = createCsrfTokenStore();
    csrfTokenStore.set("csrf-abc");
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await apiFetch(
      "/api/mrs/1/merge",
      { method: "POST", body: JSON.stringify({ a: 1 }) },
      { csrfTokenStore },
    );

    const [, init] = firstCall(fetchMock);
    expect(new Headers(init.headers).get(CSRF_TOKEN_HEADER)).toBe("csrf-abc");
  });

  it("PATCH 与 DELETE 写请求都带，GET 读请求不带", async () => {
    const csrfTokenStore = createCsrfTokenStore();
    csrfTokenStore.set("csrf-xyz");
    // 每次调用返回新的 Response：Response body 只能读一次。
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ ok: true })));

    await apiFetch("/api/mrs/1", { method: "PATCH" }, { csrfTokenStore });
    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBe("csrf-xyz");

    fetchMock.mockClear();
    await apiFetch("/api/mrs/1", { method: "DELETE" }, { csrfTokenStore });
    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBe("csrf-xyz");

    fetchMock.mockClear();
    await apiFetch("/api/notifications", undefined, { csrfTokenStore });
    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBeNull();
  });

  it("未注入 provider 时写请求也不带该头", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await apiFetch("/api/mrs", { method: "POST", body: "{}" });
    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBeNull();
  });

  it("store 为空时不发送空令牌头", async () => {
    const csrfTokenStore = createCsrfTokenStore();
    csrfTokenStore.set("");
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await apiFetch("/api/mrs", { method: "POST", body: "{}" }, { csrfTokenStore });

    expect(csrfTokenStore.get()).toBeNull();
    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBeNull();
  });

  it("调用方显式传的自定义 X-CSRF-Token 不被覆盖", async () => {
    const csrfTokenStore = createCsrfTokenStore();
    csrfTokenStore.set("from-store");
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await apiFetch(
      "/api/mrs",
      { method: "POST", headers: { [CSRF_TOKEN_HEADER]: "from-caller" } },
      { csrfTokenStore },
    );

    expect(new Headers(firstCall(fetchMock)[1].headers).get(CSRF_TOKEN_HEADER)).toBe("from-caller");
  });

  it("401 unauthenticated 只归一化，不自动重试，也不吞掉 cause 语义", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { code: "unauthenticated", message: "请重新登录", requestId: "srv-req-401" } },
        { status: 401 },
      ),
    );

    const error = await captureError(
      apiFetch("/api/session", { method: "POST" }, { csrfTokenStore: createCsrfTokenStore() }),
    );

    expect(error.code).toBe("unauthenticated");
    expect(error.status).toBe(401);
    expect(error.requestId).toBe("srv-req-401");
    expect(error.message).toBe("请重新登录");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error.cause).toBeUndefined();
  });

  it("CSRF 令牌不落 localStorage / sessionStorage", async () => {
    const localSetItem = vi.fn();
    const sessionSetItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem: localSetItem, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("sessionStorage", {
      setItem: sessionSetItem,
      getItem: vi.fn(),
      removeItem: vi.fn(),
    });

    const csrfTokenStore = createCsrfTokenStore();
    csrfTokenStore.set("csrf-abc");
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await apiFetch("/api/mrs", { method: "POST", body: "{}" }, { csrfTokenStore });

    expect(localSetItem).not.toHaveBeenCalled();
    expect(sessionSetItem).not.toHaveBeenCalled();
  });
});

describe("fetchList 列表信封与分页", () => {
  const envelope: ListEnvelope<NotificationItem> = {
    items: [
      {
        notification_id: "n-1",
        event_type: "mr_created",
        resource_type: "merge_request",
        resource_id: "mr-1",
        project_id: "proj-1",
        project_slug: "demo",
        occurred_at: "2026-12-15T02:00:00.000Z",
        read: false,
        permanent: false,
      },
    ],
    total: 7,
    next_cursor: "abc==def",
    snapshot_token: "snap-1",
  };

  it("信封字段原样透传，游标不解析", async () => {
    fetchMock.mockResolvedValue(jsonResponse(envelope));
    const list = await fetchList<NotificationItem>("/api/notifications");
    expect(list).toEqual(envelope);
    expect(list.total).toBe(7);
    expect(list.next_cursor).toBe("abc==def");
    expect(list.snapshot_token).toBe("snap-1");
  });

  it("翻页携带 snapshot_token，页大小夹在 100 以内", async () => {
    fetchMock.mockResolvedValue(jsonResponse(envelope));
    await fetchList("/api/notifications", {
      cursor: "cur-1",
      pageSize: 500,
      snapshotToken: "snap-1",
    });
    const [path] = firstCall(fetchMock);
    expect(path).toBe("/api/notifications?cursor=cur-1&snapshot_token=snap-1&page_size=100");
  });

  it("不传参数时不拼查询串，也不请求额外页大小", async () => {
    fetchMock.mockResolvedValue(jsonResponse(envelope));
    await fetchList("/api/notifications");
    const [path] = firstCall(fetchMock);
    expect(path).toBe("/api/notifications");
  });

  it("已有查询串时用 & 追加，游标按原样编码", async () => {
    fetchMock.mockResolvedValue(jsonResponse(envelope));
    await fetchList("/api/notifications?filter=unread", { cursor: "a==b", pageSize: 0 });
    const [path] = firstCall(fetchMock);
    expect(path).toBe("/api/notifications?filter=unread&cursor=a%3D%3Db&page_size=1");
  });

  it("传入 tracker 时 permission_version 变化只通知一次", async () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    const unsubscribe = tracker.subscribe((version) => seen.push(version));

    fetchMock.mockResolvedValueOnce(jsonResponse({ ...envelope, permission_version: 4 }));
    await fetchList("/api/notifications", {}, { permissionTracker: tracker });
    expect(tracker.getVersion()).toBe(4);
    expect(seen).toEqual([]);

    fetchMock.mockResolvedValueOnce(jsonResponse({ ...envelope, permission_version: 4 }));
    await fetchList("/api/notifications", {}, { permissionTracker: tracker });
    expect(seen).toEqual([]);

    fetchMock.mockResolvedValueOnce(jsonResponse({ ...envelope, permission_version: 5 }));
    await fetchList("/api/notifications", {}, { permissionTracker: tracker });
    expect(seen).toEqual([5]);
    expect(tracker.getVersion()).toBe(5);

    unsubscribe();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...envelope, permission_version: 6 }));
    await fetchList("/api/notifications", {}, { permissionTracker: tracker });
    expect(seen).toEqual([5]);
    expect(tracker.getVersion()).toBe(6);
  });

  it("RSC 场景不传 tracker 时没有任何副作用", async () => {
    const tracker = createPermissionTracker();
    // 每次调用返回新的 Response：Response body 只能读一次。
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ ...envelope, permission_version: 9 })),
    );

    // readResource 的调用形态：只有 path，没有 options（app/features/http/read.ts）。
    await apiFetch("/api/projects/essays/mrs");

    expect(tracker.getVersion()).toBeNull();
    expect(createPermissionTracker().getVersion()).toBeNull();

    // 同一进程内的另一个 tracker 也不会因为前一次请求被推进。
    const other = createPermissionTracker();
    other.observe(2);
    await apiFetch("/api/projects/essays/mrs");
    expect(other.getVersion()).toBe(2);
  });

  it("只把 permission_version 记到传入的 tracker，不串到另一个实例", async () => {
    const mine = createPermissionTracker();
    const theirs = createPermissionTracker();
    fetchMock.mockResolvedValue(jsonResponse({ ...envelope, permission_version: 7 }));

    await apiFetch("/api/notifications", undefined, { permissionTracker: mine });

    expect(mine.getVersion()).toBe(7);
    expect(theirs.getVersion()).toBeNull();
  });

  it("权限变更写响应带回 permission_version 时，传入 tracker 可观察到递增", async () => {
    const tracker = createPermissionTracker();
    const seen: number[] = [];
    tracker.subscribe((version) => seen.push(version));

    fetchMock.mockResolvedValueOnce(jsonResponse({ project_id: "p1", permission_version: 2 }));
    await apiFetch(
      "/api/projects",
      { method: "POST", body: JSON.stringify({}) },
      {
        permissionTracker: tracker,
      },
    );
    expect(tracker.getVersion()).toBe(2);
    expect(seen).toEqual([]);

    fetchMock.mockResolvedValueOnce(jsonResponse({ project_id: "p2", permission_version: 3 }));
    await apiFetch(
      "/api/projects",
      { method: "POST", body: JSON.stringify({}) },
      {
        permissionTracker: tracker,
      },
    );
    expect(tracker.getVersion()).toBe(3);
    expect(seen).toEqual([3]);
  });
});
