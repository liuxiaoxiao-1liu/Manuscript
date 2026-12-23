import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { DEFAULT_AUTH_CONFIG } from "@server/auth/config";
import { isSessionUsable } from "@server/auth/session";
import { sessions, users } from "@db/schema";

const NOW = new Date("2026-12-15T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

function columnNames(table: Parameters<typeof getTableConfig>[0]): string[] {
  return getTableConfig(table)
    .columns.map((column) => column.name)
    .sort();
}

describe("会话有效性判定（02 §14.3）", () => {
  it("未撤销且未过期 → 可用", () => {
    expect(isSessionUsable({ expiresAt: new Date(NOW.getTime() + 1), revokedAt: null }, NOW)).toBe(
      true,
    );
  });

  it("恰好到期即不可用（边界不含等号）", () => {
    expect(isSessionUsable({ expiresAt: NOW, revokedAt: null }, NOW)).toBe(false);
  });

  it("已过期不可用", () => {
    expect(isSessionUsable({ expiresAt: new Date(NOW.getTime() - 1), revokedAt: null }, NOW)).toBe(
      false,
    );
  });

  it("已撤销不可用，即使尚未过期", () => {
    expect(
      isSessionUsable(
        { expiresAt: new Date(NOW.getTime() + HOUR_MS), revokedAt: new Date(NOW) },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("会话有效期配置（02 §14.3）", () => {
  it("绝对有效期 30 天", () => {
    expect(DEFAULT_AUTH_CONFIG.session.absoluteTtlMs).toBe(30 * 24 * HOUR_MS);
  });
});

describe("表结构不变量（02 §2、§14.3）", () => {
  it("sessions 列等于白名单：只有身份与时间，没有角色或权限快照", () => {
    expect(columnNames(sessions)).toEqual([
      "created_at",
      "csrf_token_hash",
      "expires_at",
      "id",
      "last_seen_at",
      "revoked_at",
      "token_hash",
      "user_id",
    ]);
  });

  it("users 增加 password_hash 列", () => {
    expect(columnNames(users)).toContain("password_hash");
  });
});
