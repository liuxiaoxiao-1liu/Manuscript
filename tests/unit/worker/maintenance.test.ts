import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

import type { Database } from "@server/repositories";
import type { Logger } from "@server/observability/logger";

import {
  DEFAULT_MAINTENANCE_INTERVAL_MS,
  MERGE_IDEMPOTENCY_RETENTION_MS,
  computeMergeIdempotencyCutoff,
  isMaintenanceDue,
  purgeExpiredMergeIdempotency,
} from "../../../worker/maintenance";

interface FakeRow {
  readonly mrId: string;
  readonly createdAt: Date;
}

interface LogEntry {
  readonly message: string;
  readonly fields: Record<string, unknown> | undefined;
}

function recordingLogger(entries: LogEntry[]): Logger {
  const push = (message: string, fields?: Record<string, unknown>) => {
    entries.push({ message, fields });
  };
  return { debug: push, info: push, warn: push, error: push };
}

// 不连库的假执行器：保留真实仓储层生成的删除条件，按 SQL 里的 `< $1` 与参数判断行是否命中，
// 这样边界语义仍由 purgeMergeIdempotencyBefore 的 lt 条件决定，而不是测试自己重写一遍。
function fakeDatabase(rows: FakeRow[]): Database {
  const dialect = new PgDialect();
  const db = {
    delete: () => ({
      where: (condition: SQL) => ({
        returning: async () => {
          const compiled = dialect.sqlToQuery(condition);
          if (!compiled.sql.includes("< $1") || compiled.params.length !== 1) {
            throw new Error(`意外的清理条件：${compiled.sql}`);
          }
          const cutoff = new Date(String(compiled.params[0]));
          const matched = rows.filter((row) => row.createdAt.getTime() < cutoff.getTime());
          for (const row of matched) {
            const index = rows.indexOf(row);
            if (index >= 0) {
              rows.splice(index, 1);
            }
          }
          return matched.map((row) => ({ mrId: row.mrId }));
        },
      }),
    }),
  };
  return db as unknown as Database;
}

describe("merge_idempotency 过期清理（02 §2 / 07 §5）", () => {
  it("只在超过 24 小时时删除：恰好 24 小时前保留，早 1ms 删除", async () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const cutoff = computeMergeIdempotencyCutoff(now);
    expect(cutoff.toISOString()).toBe("2026-12-14T12:00:00.000Z");
    expect(MERGE_IDEMPOTENCY_RETENTION_MS).toBe(24 * 60 * 60 * 1000);

    const rows: FakeRow[] = [
      { mrId: "mr-expired", createdAt: new Date(cutoff.getTime() - 1) },
      { mrId: "mr-boundary", createdAt: new Date(cutoff.getTime()) },
      { mrId: "mr-fresh", createdAt: new Date(cutoff.getTime() + 1) },
    ];
    const entries: LogEntry[] = [];

    const deleted = await purgeExpiredMergeIdempotency(
      { db: fakeDatabase(rows), logger: recordingLogger(entries) },
      cutoff,
    );

    expect(deleted).toBe(1);
    expect(rows.map((row) => row.mrId)).toEqual(["mr-boundary", "mr-fresh"]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.fields).toEqual({
      deleted: 1,
      purgeBefore: "2026-12-14T12:00:00.000Z",
    });
    expect(Object.keys(entries[0]?.fields ?? {})).toEqual(["deleted", "purgeBefore"]);
  });

  it("重复调用幂等：第二次删除 0 行且不抛错", async () => {
    const cutoff = new Date("2026-12-14T12:00:00.000Z");
    const rows: FakeRow[] = [
      { mrId: "mr-old-1", createdAt: new Date(cutoff.getTime() - 60_000) },
      { mrId: "mr-old-2", createdAt: new Date(cutoff.getTime() - 120_000) },
      { mrId: "mr-keep", createdAt: new Date(cutoff.getTime()) },
    ];
    const entries: LogEntry[] = [];
    const deps = { db: fakeDatabase(rows), logger: recordingLogger(entries) };

    const first = await purgeExpiredMergeIdempotency(deps, cutoff);
    const second = await purgeExpiredMergeIdempotency(deps, cutoff);

    expect(first).toBe(2);
    expect(second).toBe(0);
    expect(rows.map((row) => row.mrId)).toEqual(["mr-keep"]);
    expect(entries.map((entry) => entry.fields?.["deleted"])).toEqual([2, 0]);
  });

  it("固定间隔调度：首次执行，间隔内跳过，达到间隔再次执行", () => {
    const intervalMs = 60 * 60 * 1000;
    expect(DEFAULT_MAINTENANCE_INTERVAL_MS).toBe(intervalMs);

    expect(isMaintenanceDue(undefined, 1_000)).toBe(true);
    expect(isMaintenanceDue(1_000, 1_000 + intervalMs - 1)).toBe(false);
    expect(isMaintenanceDue(1_000, 1_000 + intervalMs)).toBe(true);
    expect(isMaintenanceDue(1_000, 1_000 + intervalMs * 3, intervalMs)).toBe(true);
  });
});
