/**
 * T20 所有权交接（02 §3 T20、02 §6）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { projects } from "@db/schema";

import { eq } from "drizzle-orm";

import { HttpBoundaryError, errorHttpStatus } from "@server/http";

import { transferOwnership } from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";

import {
  atSeconds,
  cleanupCommandPrefix,
  createCommandPrefix,
  seedBranch,
  seedProject,
  type SeedProjectResult,
} from "./support/fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

interface Rejection {
  readonly code: string;
  readonly status: number;
}

async function rejection(run: () => Promise<unknown>): Promise<Rejection> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return { code: error.code, status: errorHttpStatus(error.code) };
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
}

suite("T20 所有权交接", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  async function seed(label: string): Promise<SeedProjectResult> {
    const prefix = createCommandPrefix(label);
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix);
    await seedBranch(database().db, {
      id: `${prefix}-branch`,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    return fixture;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupCommandPrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
  }, 60_000);

  it("归档项目上的交接返回 410 project_archived", async () => {
    const fixture = await seed("transfer-archived");
    const archivedPrefix = fixture.prefix;
    await database()
      .db.update(projects)
      .set({ archivedAt: atSeconds(50) })
      .where(eq(projects.id, fixture.projectId));

    expect(
      await rejection(() =>
        transferOwnership(
          fixture.ownerId,
          {
            projectId: fixture.projectId,
            targetUserId: fixture.authorId,
            opId: `${archivedPrefix}-op-archived`,
          },
          { db: database().db, now: atSeconds(100) },
        ),
      ),
    ).toEqual({ code: "project_archived", status: 410 });
  });
});
