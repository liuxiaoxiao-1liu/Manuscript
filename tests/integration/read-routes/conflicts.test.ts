/**
 * 冲突面板双视图读路由集成测试（01 §5、01 §6 不变量 5、02 §9、§10、§11、03 §3）。
 *
 * 真实库、唯一前缀造数并清理；覆盖主编全量版、发起人受限版与递归禁键扫描、
 * 主编兼发起人按发起人优先、越权身份 404、归档 410/404、非 approved_conflicted 404、
 * 已解派审稿人与已移出协作者 404。断言状态码、键集与具体字段值。
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  mainRevisions,
  mergeRequestCollaborators,
  mergeRequests,
  projects,
  users,
} from "@db/schema";
import { ERROR_CODES } from "@server/http";
import {
  APPROVED_CONFLICTED,
  APPROVED_PENDING_MERGE,
  AUTHOR_ROLE,
  type MrStatus,
} from "@server/repositories";
import type { Database } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";
import {
  AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
  findForbiddenKeysDeep,
} from "@server/services/conflicts";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/conflicts/route";
import {
  activeEntry,
  acquireContentSerializationLock,
  addProjectMember,
  allocateParagraphs,
  createMergePrefix,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  snapshotOf,
} from "../commands-merge/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  expectCommonHeaders,
  expectRouteError,
  getRequest,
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

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const REV1_TIME = new Date("2026-01-01T23:59:00.000Z");
const REV2_TIME = new Date("2026-01-02T00:01:00.000Z");
const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);

const OWNER_KEYS = [
  "competing_mr_ids",
  "conflict_segments",
  "main_history",
  "other_conflicts",
  "queue_position",
  "resubmit_action",
  "scope",
  "segment_owners",
];
const AUTHOR_KEYS = ["conflict_segments", "main_history", "resubmit_action"];
const COMPETING_KEYS = ["competing_mr_ids", "queue_position", "other_conflicts", "segment_owners"];

interface ConflictScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly ownerId: string;
  readonly owner2Id: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly outsiderId: string;
  readonly collaboratorId: string;
  readonly removedCollaboratorId: string;
  readonly mrId: string;
  readonly pendingMrId: string;
  readonly ownerAuthoredMrId: string;
  readonly p0: string;
}

async function seedConflictScenario(
  db: Database,
  prefix: string,
  options: { readonly archived?: boolean } = {},
): Promise<ConflictScenario> {
  const core = await seedMergeScenario(db, prefix);
  const { projectId, branchId, ownerId, authorId, reviewerId } = core;
  const collaboratorId = `${prefix}-user-collab`;
  const removedCollaboratorId = `${prefix}-user-removed-collab`;
  await db.insert(users).values(
    [collaboratorId, removedCollaboratorId].map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: id,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  await addProjectMember(db, projectId, collaboratorId, AUTHOR_ROLE);
  await addProjectMember(db, projectId, removedCollaboratorId, AUTHOR_ROLE);
  if (options.archived === true) {
    await db
      .update(projects)
      .set({ archivedAt: atSeconds(50) })
      .where(eq(projects.id, projectId));
  }

  const [p0, p1, p2] = await allocateParagraphs(db, projectId, 3);
  if (p0 === undefined || p1 === undefined || p2 === undefined) {
    throw new Error("段落 ID 分配失败");
  }
  const baseToken = `${prefix}-token-1`;
  const currentToken = `${prefix}-token-2`;
  const commitId = `${prefix}-commit-1`;
  const baseSnap = snapshotOf([
    activeEntry(p0, 0, "b0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "b2"),
  ]);
  const headSnap = snapshotOf([
    activeEntry(p0, 0, "h0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "b2"),
  ]);
  const currentSnap = snapshotOf([
    activeEntry(p0, 0, "m0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "m2"),
  ]);
  await seedMainRevision(db, { projectId, seq: 1, token: baseToken, snapshot: baseSnap });
  await seedBranchCommit(db, { projectId, branchId, commitId, seq: 1, snapshot: headSnap });
  await seedMainRevision(db, { projectId, seq: 2, token: currentToken, snapshot: currentSnap });
  const setRevDate = (seq: number, createdAt: Date) =>
    db
      .update(mainRevisions)
      .set({ createdAt })
      .where(and(eq(mainRevisions.projectId, projectId), eq(mainRevisions.seq, seq)));
  await setRevDate(1, REV1_TIME);
  await setRevDate(2, REV2_TIME);

  const mrId = `${prefix}-mr`;
  const pendingMrId = `${prefix}-mr-pending`;
  const ownerAuthoredMrId = `${prefix}-mr-owner`;
  const mrRow = (id: string, status: MrStatus, mrAuthorId: string) => ({
    id,
    projectId,
    authorId: mrAuthorId,
    branchId,
    status,
    roundNumber: 1,
    assigneeId: reviewerId,
    approvedBaseToken: baseToken,
    baseRevisionInternal: "1",
    headRevisionInternal: commitId,
  });
  await seedMergeMr(db, mrRow(mrId, APPROVED_CONFLICTED, authorId));
  await seedMergeMr(db, mrRow(pendingMrId, APPROVED_PENDING_MERGE, authorId));
  await seedMergeMr(db, mrRow(ownerAuthoredMrId, APPROVED_CONFLICTED, ownerId));
  await db.insert(mergeRequestCollaborators).values([
    { mrId, userId: collaboratorId, createdAt: atSeconds(32) },
    { mrId, userId: removedCollaboratorId, createdAt: atSeconds(33) },
  ]);

  return {
    prefix,
    projectId,
    slug: core.slug,
    ownerId,
    owner2Id: core.owner2Id,
    authorId,
    reviewerId,
    outsiderId: core.outsiderId,
    collaboratorId,
    removedCollaboratorId,
    mrId,
    pendingMrId,
    ownerAuthoredMrId,
    p0,
  };
}

// paragraph_versions 的不可变触发器会拒绝 DELETE，清理时必须在同一连接上短暂停用；与内容 / 分支测试共用同一把锁。
const CLEANUP_TARGETS =
  "sessions:user_id,merge_idempotency:mr_id,merge_request_rounds:mr_id," +
  "merge_request_collaborators:mr_id,notification_outbox:op_id,notifications:project_id," +
  "merge_requests:id,paragraph_versions:project_id,paragraphs:project_id," +
  "main_revisions:project_id,branch_commits:branch_id,branches:project_id," +
  "member_removal_events:project_id,project_members:project_id,projects:id,users:id";

async function cleanupConflictPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  const client = await handle.pool.connect();
  try {
    await client.query(`alter table "public"."paragraph_versions" disable trigger user`);
    try {
      for (const target of CLEANUP_TARGETS.split(",")) {
        const [table, column] = target.split(":");
        await client.query(`delete from "public"."${table}" where "${column}" like $1`, [pattern]);
      }
    } finally {
      await client.query(`alter table "public"."paragraph_versions" enable trigger user`);
    }
  } finally {
    client.release();
  }
}

function conflictRequest(input: {
  readonly cookie: string | undefined;
  readonly slug: string;
  readonly mrId: string;
  readonly rid: string;
}): Promise<Response> {
  const path = `/api/projects/${encodeURIComponent(input.slug)}/merge-requests/${encodeURIComponent(
    input.mrId,
  )}/conflicts`;
  return getConflictRoute(getRequest(path, input.rid, input.cookie), {
    params: Promise.resolve({ slug: input.slug, mrId: input.mrId }),
  });
}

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
