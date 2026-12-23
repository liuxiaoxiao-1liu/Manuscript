/**
 * 成员退出与移除权限边界（02 §4、§8）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches, projects } from "@db/schema";
import { CLOSE_REASON, EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import { eq } from "drizzle-orm";

import { HttpBoundaryError, errorHttpStatus } from "@server/http";
import { leaveProject, removeMember } from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupCommandPrefix,
  createCommandPrefix,
  findMrRow,
  listAllNotificationsForUser,
  listNotificationsByProject,
  seedBranch,
  seedMr,
  seedProject,
  type SeedProjectResult,
} from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const STATUS_PENDING = MR_STATUS[0];
const STATUS_CLOSED = MR_STATUS[7];
const CLOSE_SYSTEM = CLOSE_REASON[2];
const EVENT_MEMBER_REMOVED = EVENT_TYPE[13];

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

suite("成员退出与移除权限边界", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  async function seedBase(label: string): Promise<SeedProjectResult> {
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

  it("成员退出：T17 关闭其 MR，分支置 abandoned_mark，当事人收账号级通知，剩余成员存在时不归档", async () => {
    const fixture = await seedBase("leave-author");
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });

    const result = await leaveProject(
      fixture.authorId,
      { projectId: fixture.projectId, opId: `${fixture.prefix}-op-leave` },
      { db: database().db, now: new Date() },
    );

    expect(result.archived).toBe(false);
    expect(result.transitions.map((item) => item.transition)).toEqual(["T17"]);
    const row = await findMrRow(database().db, mrId);
    expect(row?.status).toBe(STATUS_CLOSED);
    expect(row?.closeReason).toBe(CLOSE_SYSTEM);

    const branchRows = await database()
      .db.select({ abandonedMark: branches.abandonedMark })
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branchRows[0]?.abandonedMark).toBe(true);

    const leaverRows = await listAllNotificationsForUser(database().db, fixture.authorId);
    expect(leaverRows).toHaveLength(1);
    expect(leaverRows[0]?.eventType).toBe(EVENT_MEMBER_REMOVED);
    expect(leaverRows[0]?.projectId).toBeNull();
    expect(leaverRows[0]?.permanent).toBe(true);
    const projectRows = await listNotificationsByProject(database().db, fixture.projectId);
    const memberRemovedForOwner = projectRows.filter(
      (item) => item.eventType === EVENT_MEMBER_REMOVED,
    );
    expect(memberRemovedForOwner).toHaveLength(1);
    expect(memberRemovedForOwner[0]?.userId).toBe(fixture.ownerId);
  });

  it("最后一名成员退出：项目归档，全部未结 MR（含非退出者发起）走 T17，仅本人收账号级通知", async () => {
    const prefix = createCommandPrefix("leave-last");
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix, {
      includeAuthor: false,
      includeReviewer: false,
    });
    const branchId = `${fixture.prefix}-branch`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.ownerId,
    });
    const mrByOther = `${fixture.prefix}-mr-other`;
    const mrByOwner = `${fixture.prefix}-mr-owner`;
    await seedMr(database().db, {
      id: mrByOther,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });
    await seedMr(database().db, {
      id: mrByOwner,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(11),
    });

    const result = await leaveProject(
      fixture.ownerId,
      { projectId: fixture.projectId, opId: `${fixture.prefix}-op-leave` },
      { db: database().db, now: new Date() },
    );

    expect(result.archived).toBe(true);
    expect(result.transitions.map((item) => item.transition)).toEqual(["T17", "T17"]);
    for (const mrId of [mrByOther, mrByOwner]) {
      const row = await findMrRow(database().db, mrId);
      expect(row?.status).toBe(STATUS_CLOSED);
      expect(row?.closeReason).toBe(CLOSE_SYSTEM);
    }
    const projectRows = await database()
      .db.select({ archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, fixture.projectId));
    expect(projectRows[0]?.archivedAt).not.toBeNull();
    const branchRows = await database()
      .db.select({ abandonedMark: branches.abandonedMark })
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branchRows[0]?.abandonedMark).toBe(true);

    const ownerRows = await listAllNotificationsForUser(database().db, fixture.ownerId);
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0]?.eventType).toBe(EVENT_MEMBER_REMOVED);
    expect(ownerRows[0]?.projectId).toBeNull();
    expect(ownerRows[0]?.permanent).toBe(true);
  });

  it("非成员访问返回 404 not_found，普通成员移除他人返回 403 forbidden", async () => {
    const fixture = await seedBase("remove-guard");
    const opId = `${fixture.prefix}-op-guard`;

    expect(
      await rejection(() =>
        removeMember(
          fixture.outsiderId,
          { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
          { db: database().db, now: new Date() },
        ),
      ),
    ).toEqual({ code: "not_found", status: 404 });
    expect(
      await rejection(() =>
        removeMember(
          fixture.authorId,
          { projectId: fixture.projectId, targetUserId: fixture.reviewerId, opId },
          { db: database().db, now: new Date() },
        ),
      ),
    ).toEqual({ code: "forbidden", status: 403 });
  });
});
