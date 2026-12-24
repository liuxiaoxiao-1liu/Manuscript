/**
 * 冲突面板双视图读路由集成测试（01 §5、01 §6 不变量 5、02 §9、§10、§11、03 §3）。
 *
 * 真实库、唯一前缀造数并清理；覆盖主编全量版、发起人受限版与递归禁键扫描、
 * 主编兼发起人按发起人优先、越权身份 404、归档 410/404、非 approved_conflicted 404、
 * 已解派审稿人与已移出协作者 404。断言状态码、键集与具体字段值。
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { mergeRequestCollaborators, mergeRequests } from "@db/schema";
import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";
import {
  AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
  findForbiddenKeysDeep,
} from "@server/services/conflicts";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { acquireContentSerializationLock, createMergePrefix } from "../commands-merge/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  AUTHOR_KEYS,
  COMPETING_KEYS,
  OWNER_KEYS,
  cleanupConflictPrefix,
  conflictRequest,
  seedConflictScenario,
  type ConflictScenario,
} from "./conflicts-route-fixtures";
import {
  expectCommonHeaders,
  expectRouteError,
  installReadRouteRuntime,
  issueCookie,
  readJsonRecord,
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("冲突面板双视图读路由：可见性、键集与归档", () => {
  const prefix = createMergePrefix("conflicts-main");
  const archivedPrefix = createMergePrefix("conflicts-archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: ConflictScenario;
  let archived: ConflictScenario;
  const cookieByUser = new Map<string, string>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentSerializationLock(handle);
    await cleanupConflictPrefix(handle, prefix);
    await cleanupConflictPrefix(handle, archivedPrefix);
    scenario = await seedConflictScenario(database().db, prefix);
    archived = await seedConflictScenario(database().db, archivedPrefix, { archived: true });
    const context = installReadRouteRuntime(database().db);
    for (const s of [scenario, archived]) {
      for (const userId of [
        s.ownerId,
        s.owner2Id,
        s.authorId,
        s.reviewerId,
        s.outsiderId,
        s.collaboratorId,
        s.removedCollaboratorId,
      ]) {
        cookieByUser.set(userId, await issueCookie(context, userId));
      }
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupConflictPrefix(handle, prefix);
      await cleanupConflictPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("主编（非发起人）得到全量版：含 competing_mr_ids 等键，值与主干历史来源键精确匹配", async () => {
    const rid = "rid-conflict-owner-full";
    const response = await conflictRequest({
      cookie: cookieByUser.get(scenario.ownerId),
      slug: scenario.slug,
      mrId: scenario.mrId,
      rid,
    });
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    const body = await readJsonRecord(response);
    expect(sortedKeys(body)).toEqual(OWNER_KEYS);
    expect(body).toEqual({
      scope: "owner_full",
      conflict_segments: [
        { paragraph_id: scenario.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      ],
      competing_mr_ids: [],
      queue_position: null,
      other_conflicts: [],
      segment_owners: [],
      main_history: [
        { version_no: 1, date_utc: "2026-01-01", source_mr_id: null },
        { version_no: 2, date_utc: "2026-01-02", source_mr_id: null },
      ],
      resubmit_action: false,
    });
  });

  it("发起人得到受限版：键集白名单且递归扫描无禁键", async () => {
    const rid = "rid-conflict-author-restricted";
    const response = await conflictRequest({
      cookie: cookieByUser.get(scenario.authorId),
      slug: scenario.slug,
      mrId: scenario.mrId,
      rid,
    });
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    const body = await readJsonRecord(response);
    expect(sortedKeys(body)).toEqual(AUTHOR_KEYS);
    expect(body).toEqual({
      conflict_segments: [
        { paragraph_id: scenario.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      ],
      main_history: [
        { version_no: 1, date_utc: "2026-01-01" },
        { version_no: 2, date_utc: "2026-01-02" },
      ],
      resubmit_action: true,
    });
    expect(findForbiddenKeysDeep(body, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([]);
    expect(findForbiddenKeysDeep(body, COMPETING_KEYS)).toEqual([]);
  });

  it("同一人既主编又是发起人：按 03 §3 发起人优先返回受限版", async () => {
    const rid = "rid-conflict-owner-as-author";
    const response = await conflictRequest({
      cookie: cookieByUser.get(scenario.ownerId),
      slug: scenario.slug,
      mrId: scenario.ownerAuthoredMrId,
      rid,
    });
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    const body = await readJsonRecord(response);
    expect(sortedKeys(body)).toEqual(AUTHOR_KEYS);
    expect(body["resubmit_action"]).toBe(true);
    expect(body["scope"]).toBeUndefined();
    expect(findForbiddenKeysDeep(body, COMPETING_KEYS)).toEqual([]);
    expect(findForbiddenKeysDeep(body, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([]);
  });

  it("审稿人 / 协作者 / 非成员 / 未关联作者 / 未登录一律 404 not_found", async () => {
    const identities: readonly (readonly [string, string | undefined])[] = [
      ["reviewer", cookieByUser.get(scenario.reviewerId)],
      ["collaborator", cookieByUser.get(scenario.collaboratorId)],
      ["removed-collaborator", cookieByUser.get(scenario.removedCollaboratorId)],
      ["outsider", cookieByUser.get(scenario.outsiderId)],
      ["other-author", cookieByUser.get(scenario.owner2Id)],
      ["anonymous", undefined],
    ];
    for (const [label, cookie] of identities) {
      const rid = `rid-conflict-hidden-${label}`;
      await expectRouteError(
        await conflictRequest({ cookie, slug: scenario.slug, mrId: scenario.mrId, rid }),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });

  it("非 approved_conflicted 状态按资源不存在返 404", async () => {
    for (const [label, userId] of [
      ["owner", scenario.ownerId],
      ["author", scenario.authorId],
    ] as const) {
      const rid = `rid-conflict-not-conflicted-${label}`;
      await expectRouteError(
        await conflictRequest({
          cookie: cookieByUser.get(userId),
          slug: scenario.slug,
          mrId: scenario.pendingMrId,
          rid,
        }),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });

  it("已解派审稿人与已移出协作者仍 404（不变量 5），主编不受影响", async () => {
    const deassignedRid = "rid-conflict-reviewer-before";
    await expectRouteError(
      await conflictRequest({
        cookie: cookieByUser.get(scenario.reviewerId),
        slug: scenario.slug,
        mrId: scenario.mrId,
        rid: deassignedRid,
      }),
      404,
      ERROR_CODES.not_found,
      deassignedRid,
    );
    await database()
      .db.update(mergeRequests)
      .set({ assigneeId: null })
      .where(eq(mergeRequests.id, scenario.mrId));

    const removedRid = "rid-conflict-removed-collab-before";
    await expectRouteError(
      await conflictRequest({
        cookie: cookieByUser.get(scenario.removedCollaboratorId),
        slug: scenario.slug,
        mrId: scenario.mrId,
        rid: removedRid,
      }),
      404,
      ERROR_CODES.not_found,
      removedRid,
    );
    await database()
      .db.delete(mergeRequestCollaborators)
      .where(
        and(
          eq(mergeRequestCollaborators.mrId, scenario.mrId),
          eq(mergeRequestCollaborators.userId, scenario.removedCollaboratorId),
        ),
      );

    for (const [label, userId] of [
      ["deassigned-reviewer", scenario.reviewerId],
      ["removed-collaborator", scenario.removedCollaboratorId],
    ] as const) {
      const rid = `rid-conflict-after-${label}`;
      await expectRouteError(
        await conflictRequest({
          cookie: cookieByUser.get(userId),
          slug: scenario.slug,
          mrId: scenario.mrId,
          rid,
        }),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
    const ownerRid = "rid-conflict-owner-after";
    const ownerResponse = await conflictRequest({
      cookie: cookieByUser.get(scenario.ownerId),
      slug: scenario.slug,
      mrId: scenario.mrId,
      rid: ownerRid,
    });
    expect(ownerResponse.status).toBe(200);
    expect(sortedKeys(await readJsonRecord(ownerResponse))).toEqual(OWNER_KEYS);
  });

  it("归档项目：可见主编 / 发起人 410 project_archived，不可见与未登录仍 404", async () => {
    for (const [label, userId] of [
      ["owner", archived.ownerId],
      ["author", archived.authorId],
    ] as const) {
      const rid = `rid-conflict-archived-${label}`;
      await expectRouteError(
        await conflictRequest({
          cookie: cookieByUser.get(userId),
          slug: archived.slug,
          mrId: archived.mrId,
          rid,
        }),
        410,
        ERROR_CODES.project_archived,
        rid,
      );
    }
    const hidden: readonly (readonly [string, string | undefined])[] = [
      ["reviewer", cookieByUser.get(archived.reviewerId)],
      ["outsider", cookieByUser.get(archived.outsiderId)],
      ["anonymous", undefined],
    ];
    for (const [label, cookie] of hidden) {
      const rid = `rid-conflict-archived-hidden-${label}`;
      await expectRouteError(
        await conflictRequest({ cookie, slug: archived.slug, mrId: archived.mrId, rid }),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });
});
