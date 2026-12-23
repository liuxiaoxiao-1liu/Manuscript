import { beforeAll, describe, expect, it } from "vitest";

import { REQUEST_ID_HEADER } from "@server/http";

import { probeDatabase, reportSkip } from "../support/database";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("GET /api/health/ready：真实数据库可用（07 §5）", () => {
  let getReady: (request: Request) => Promise<Response>;

  beforeAll(async () => {
    if (!probe.available) {
      throw new Error("集成测试未连接数据库");
    }
    process.env.DATABASE_URL = probe.url;
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "s".repeat(32);
    process.env.CURSOR_SECRET = process.env.CURSOR_SECRET ?? "c".repeat(32);
    const route = await import("../../../app/api/health/ready/route");
    getReady = route.GET;
  }, 30_000);

  it("返回 200、固定响应键集、带 X-Request-Id 与 no-store", async () => {
    const response = await getReady(
      new Request("http://localhost/api/health/ready", {
        method: "GET",
        headers: { [REQUEST_ID_HEADER]: "rid-ready-ok" },
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(Object.keys(body)).toEqual(["status"]);
    expect(body["status"]).toBe("ready");
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("rid-ready-ok");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
  });
});
