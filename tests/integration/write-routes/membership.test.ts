/**
 * 写路由集成：移出成员（T17/T18 + 分支标记）、所有权交接（T20）、退出归档（02 §3/§4/§8）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { branches, projects } from "@db/schema";
import { CLOSE_REASON, MR_STATUS, PROJECT_ROLE } from "@contracts/enums";
import { closeServiceDatabase } from "@server/services";
import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { DELETE as removeMemberRoute } from "../../../app/api/projects/[slug]/members/[userId]/route";
import { POST as transferOwnershipRoute } from "../../../app/api/projects/[slug]/ownership-transfer/route";
import { POST as leaveProjectRoute } from "../../../app/api/projects/[slug]/leave/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  createCommandPrefix,
  findMrRow,
  listActiveRolesForUser,
  seedBranch,
  seedMr,
  seedProject,
  type SeedProjectResult,
} from "../commands-membership/support/fixtures";
import {
  authFor,
  cleanupWritePrefix,
  expectWriteError,
  expectWriteHeaders,
  installWriteRuntime,
  paramsOf,
  sortedKeys,
  writeRequest,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const [OWNER, AUTHOR] = PROJECT_ROLE;
const STATUS_PENDING = MR_STATUS[0];
const STATUS_IN_REVIEW = MR_STATUS[1];
const STATUS_CLOSED = MR_STATUS[7];
const CLOSE_SYSTEM = CLOSE_REASON[2];

const MEMBERSHIP_KEYS = [
  "archived",
  "permission_version",
  "project_id",
  "removed_user_id",
  "replayed",
  "transitions",
];
const TRANSFER_KEYS = [
  "next_owner_id",
  "permission_version",
  "previous_owner_id",
  "project_id",
  "replayed",
];

let counter = 0;
function nextRequestId(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-rid-${label}-${counter}`;
}

suite("写路由：成员移除、交接与退出", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installWriteRuntime> | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function runtime(): ReturnType<typeof installWriteRuntime> {
    if (context === undefined) {
      throw new Error("写路由运行时未装配");
    }
    return context;
  }

  async function seed(
    label: string,
    options: Parameters<typeof seedProject>[2] = {},
  ): Promise<SeedProjectResult> {
    const prefix = createCommandPrefix(`write-${label}`);
    prefixes.push(prefix);
    return seedProject(database().db, prefix, options);
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    context = installWriteRuntime(database().db);
  }, 30_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupWritePrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("移出发起人：T17 关闭未结 MR、分支标记 abandoned_mark、响应含变更摘要", async () => {
    const fixture = await seed("remove-author");
    const branchId = `${fixture.prefix}-branch`;
    const mrPending = `${fixture.prefix}-mr-pending`;
    const mrInReview = `${fixture.prefix}-mr-inreview`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    await seedMr(database().db, {
      id: mrPending,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });
    await seedMr(database().db, {
      id: mrInReview,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_IN_REVIEW,
      createdAt: atSeconds(11),
    });

    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const requestId = nextRequestId(fixture.prefix, "remove-author");
    const response = await removeMemberRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/members/${fixture.authorId}`,
        requestId,
        auth: ownerAuth,
        idempotencyKey: `${fixture.prefix}-op-remove-author`,
      }),
      paramsOf({ slug: fixture.slug, userId: fixture.authorId }),
    );
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(MEMBERSHIP_KEYS);
    expect(body["project_id"]).toBe(fixture.projectId);
    expect(body["removed_user_id"]).toBe(fixture.authorId);
    expect(body["archived"]).toBe(false);
    expect(body["replayed"]).toBe(false);
    const transitions = body["transitions"] as readonly Record<string, unknown>[];
    expect(transitions).toHaveLength(2);
    expect(transitions.map((item) => item["transition"])).toEqual(["T17", "T17"]);
    expect(sortedKeys(transitions[0] ?? {})).toEqual([
      "close_reason",
      "mr_id",
      "round_number",
      "status",
      "transition",
    ]);

    for (const mrId of [mrPending, mrInReview]) {
      const row = await findMrRow(database().db, mrId);
      expect(row?.status).toBe(STATUS_CLOSED);
      expect(row?.closeReason).toBe(CLOSE_SYSTEM);
    }
    const branchRows = await database()
      .db.select({ abandonedMark: branches.abandonedMark })
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branchRows[0]?.abandonedMark).toBe(true);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual([]);
  });

  it("移出审稿人：T18 退回待指派，清空 assignee_id 与锚点", async () => {
    const fixture = await seed("remove-reviewer");
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_IN_REVIEW,
    });

    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const requestId = nextRequestId(fixture.prefix, "remove-reviewer");
    const response = await removeMemberRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/members/${fixture.reviewerId}`,
        requestId,
        auth: ownerAuth,
        body: { user_id: fixture.reviewerId },
        idempotencyKey: `${fixture.prefix}-op-remove-reviewer`,
      }),
      paramsOf({ slug: fixture.slug, userId: fixture.reviewerId }),
    );
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(MEMBERSHIP_KEYS);
    expect(body["removed_user_id"]).toBe(fixture.reviewerId);
    const transitions = body["transitions"] as readonly Record<string, unknown>[];
    expect(transitions.map((item) => item["transition"])).toEqual(["T18"]);

    const row = await findMrRow(database().db, mrId);
    expect(row?.status).toBe(STATUS_PENDING);
    expect(row?.assigneeId).toBeNull();
    expect(row?.approvedBaseToken).toBeNull();
    expect(row?.roundNumber).toBe(1);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.reviewerId,
      }),
    ).toEqual([]);
  });

  it("交接：自交接与非成员均返 400 transfer_target_invalid；合法交接迁移 OWNER", async () => {
    const fixture = await seed("transfer");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);

    for (const [label, targetUserId] of [
      ["self", fixture.ownerId],
      ["non-member", fixture.outsiderId],
    ] as const) {
      const requestId = nextRequestId(fixture.prefix, `transfer-${label}`);
      const response = await transferOwnershipRoute(
        writeRequest({
          method: "POST",
          path: `/api/projects/${fixture.slug}/ownership-transfer`,
          requestId,
          auth: ownerAuth,
          body: { target_user_id: targetUserId },
          idempotencyKey: `${fixture.prefix}-op-transfer-${label}`,
        }),
        paramsOf({ slug: fixture.slug }),
      );
      await expectWriteError(response, 400, ERROR_CODES.transfer_target_invalid, requestId);
    }

    const successRequestId = nextRequestId(fixture.prefix, "transfer-ok");
    const success = await transferOwnershipRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${fixture.slug}/ownership-transfer`,
        requestId: successRequestId,
        auth: ownerAuth,
        body: { target_user_id: fixture.authorId },
        idempotencyKey: `${fixture.prefix}-op-transfer-ok`,
      }),
      paramsOf({ slug: fixture.slug }),
    );
    expectWriteHeaders(success, successRequestId);
    expect(success.status).toBe(200);
    const body = (await success.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(TRANSFER_KEYS);
    expect(body["project_id"]).toBe(fixture.projectId);
    expect(body["previous_owner_id"]).toBe(fixture.ownerId);
    expect(body["next_owner_id"]).toBe(fixture.authorId);
    expect(body["replayed"]).toBe(false);

    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.ownerId,
      }),
    ).toEqual([]);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual([AUTHOR, OWNER].sort());
  });

  it("退出项目：最后一名成员退出后项目归档，成员归零", async () => {
    const fixture = await seed("leave-archive", {
      includeAuthor: false,
      includeReviewer: false,
    });
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const requestId = nextRequestId(fixture.prefix, "leave");
    const response = await leaveProjectRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${fixture.slug}/leave`,
        requestId,
        auth: ownerAuth,
        idempotencyKey: `${fixture.prefix}-op-leave`,
      }),
      paramsOf({ slug: fixture.slug }),
    );
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(MEMBERSHIP_KEYS);
    expect(body["project_id"]).toBe(fixture.projectId);
    expect(body["removed_user_id"]).toBe(fixture.ownerId);
    expect(body["archived"]).toBe(true);
    expect(body["replayed"]).toBe(false);
    expect(body["transitions"]).toEqual([]);

    const projectRows = await database()
      .db.select({ archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, fixture.projectId));
    expect(projectRows[0]?.archivedAt).not.toBeNull();
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.ownerId,
      }),
    ).toEqual([]);
  });
});
