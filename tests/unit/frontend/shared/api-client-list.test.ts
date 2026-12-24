import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch, fetchList } from "../../../../app/shared/api/client";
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

let fetchMock: FetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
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
