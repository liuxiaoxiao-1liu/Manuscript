/**
 * 邀请创建 / 撤销 / 兑换（02 §7、02 §11、02 §4 T16a）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { EVENT_TYPE, MR_STATUS } from "@contracts/enums";

import { sha256Hex } from "@server/auth/tokens";
import { HttpBoundaryError, errorHttpStatus } from "@server/http";
import { acceptInvitation, createInvitation } from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupCommandPrefix,
  countMemberRows,
  countOutbox,
  createCommandPrefix,
  findInvitationRow,
  findMrRow,
  listActiveRolesForUser,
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
const STATUS_APPROVED_SELF = MR_STATUS[5];
const EVENT_MR_CREATED = EVENT_TYPE[0];
const EVENT_INVITATION_SENT = EVENT_TYPE[11];
const EVENT_INVITATION_ACCEPTED = EVENT_TYPE[12];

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

suite("邀请创建、撤销与兑换", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  async function seed(
    label: string,
    options: Parameters<typeof seedProject>[2] = {},
  ): Promise<SeedProjectResult> {
    const prefix = createCommandPrefix(label);
    prefixes.push(prefix);
    return seedProject(database().db, prefix, options);
  }

  async function invite(
    fixture: SeedProjectResult,
    overrides: {
      readonly role?: string;
      readonly normalizedValue?: string;
      readonly expiresInHours?: number;
      readonly identityType?: string;
      readonly opId?: string;
    } = {},
  ) {
    return createInvitation(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        role: overrides.role ?? "AUTHOR",
        identityType: overrides.identityType ?? "email",
        normalizedValue: overrides.normalizedValue ?? `${fixture.authorId}@example.test`,
        expiresInHours: overrides.expiresInHours ?? 24,
        opId:
          overrides.opId ?? `${fixture.prefix}-op-create-${Math.random().toString(36).slice(2)}`,
      },
      { db: database().db, now: atSeconds(100) },
    );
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

  it("创建邀请：仅主编、授 OWNER 拒绝、有效期有上限、只存哈希且明文只返回一次", async () => {
    const fixture = await seed("invite-create");
    const baseInput = {
      projectId: fixture.projectId,
      identityType: "email",
      normalizedValue: `${fixture.authorId}@example.test`,
      expiresInHours: 24,
    };
    expect(
      await rejection(() =>
        createInvitation(
          fixture.ownerId,
          { ...baseInput, role: "OWNER", opId: `${fixture.prefix}-op-owner` },
          { db: database().db, now: atSeconds(100) },
        ),
      ),
    ).toEqual({ code: "invite_role_invalid", status: 400 });
    expect(
      await rejection(() =>
        createInvitation(
          fixture.authorId,
          { ...baseInput, role: "AUTHOR", opId: `${fixture.prefix}-op-forbidden` },
          { db: database().db, now: atSeconds(100) },
        ),
      ),
    ).toEqual({ code: "forbidden", status: 403 });
    expect(
      await rejection(() =>
        createInvitation(
          fixture.ownerId,
          {
            ...baseInput,
            role: "AUTHOR",
            expiresInHours: 721,
            opId: `${fixture.prefix}-op-expiry`,
          },
          { db: database().db, now: atSeconds(100) },
        ),
      ),
    ).toEqual({ code: "invalid_request", status: 400 });
    // 02 §7：创建入口收紧为 email-only，非 email 身份类型一律 400 invalid_request。
    for (const identityType of ["phone", "EMAIL", ""]) {
      expect(
        await rejection(() =>
          createInvitation(
            fixture.ownerId,
            {
              ...baseInput,
              role: "AUTHOR",
              identityType,
              opId: `${fixture.prefix}-op-identity-${identityType}`,
            },
            { db: database().db, now: atSeconds(100) },
          ),
        ),
      ).toEqual({ code: "invalid_request", status: 400 });
    }

    const opId = `${fixture.prefix}-op-create`;
    const created = await invite(fixture, { opId });
    expect(created.replayed).toBe(false);
    expect(created.token).not.toBeNull();
    expect(created.token?.length).toBeGreaterThanOrEqual(22);
    expect(created.token).toMatch(/^[A-Za-z0-9_-]+$/);

    const row = await findInvitationRow(database().db, created.invitationId);
    expect(row?.tokenHash).toBe(sha256Hex(created.token ?? ""));
    expect(row?.tokenHash).not.toBe(created.token);
    expect(row?.usedAt).toBeNull();
    expect(row?.revokedAt).toBeNull();
    expect(row?.role).toBe("AUTHOR");
    expect(row?.normalizedValue).toBe(`${fixture.authorId}@example.test`);

    const sent = (await listNotificationsByProject(database().db, fixture.projectId)).filter(
      (item) => item.eventType === EVENT_INVITATION_SENT,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.userId).toBe(fixture.authorId);
    expect(sent[0]?.resourceType).toBe("invitation");
    expect(sent[0]?.resourceId).toBe(created.invitationId);
    expect(sent[0]?.permanent).toBe(false);

    const replay = await createInvitation(
      fixture.ownerId,
      {
        ...baseInput,
        role: "AUTHOR",
        opId,
      },
      { db: database().db, now: atSeconds(200) },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.token).toBeNull();
    expect(replay.invitationId).toBe(created.invitationId);
    expect(await countOutbox(database().db, opId)).toBe(1);
  });

  it("正常兑换：成员加入、消费邀请、触发 T16a 并写通知与 outbox", async () => {
    const fixture = await seed("invite-accept", {
      includeAuthor: false,
      includeReviewer: false,
    });
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.ownerId,
    });
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_APPROVED_SELF,
      roundNumber: 1,
      approvedBaseToken: fixture.mainToken,
      wasSelfReview: true,
    });

    const created = await invite(fixture);
    if (created.token === null) {
      throw new Error("邀请创建未返回明文令牌");
    }
    const opId = `${fixture.prefix}-op-accept`;
    const accepted = await acceptInvitation(
      fixture.authorId,
      { token: created.token, opId },
      { db: database().db, now: atSeconds(200) },
    );

    expect(accepted.wasAlreadyMember).toBe(false);
    expect(accepted.roleAdded).toBe(true);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual(["AUTHOR"]);

    const invitationRow = await findInvitationRow(database().db, created.invitationId);
    expect(invitationRow?.usedAt).not.toBeNull();

    const mrRow = await findMrRow(database().db, mrId);
    expect(mrRow?.status).toBe(STATUS_PENDING);
    expect(mrRow?.roundNumber).toBe(2);
    expect(mrRow?.wasSelfReview).toBe(true);
    expect(mrRow?.approvedBaseToken).toBeNull();

    const ownerNotifications = await listNotificationsByProject(database().db, fixture.projectId);
    const acceptedPlans = ownerNotifications.filter(
      (item) => item.eventType === EVENT_INVITATION_ACCEPTED,
    );
    expect(acceptedPlans).toHaveLength(1);
    expect(acceptedPlans[0]?.userId).toBe(fixture.ownerId);
    expect(acceptedPlans[0]?.permanent).toBe(true);
    expect(acceptedPlans[0]?.resourceType).toBe("invitation");
    expect(acceptedPlans[0]?.resourceId).toBe(created.invitationId);

    const recomputed = ownerNotifications.filter((item) => item.eventType === EVENT_MR_CREATED);
    expect(recomputed).toHaveLength(1);
    expect(recomputed[0]?.userId).toBe(fixture.ownerId);
    expect(recomputed[0]?.resourceType).toBe("merge_request");
    expect(recomputed[0]?.resourceId).toBe(mrId);
    expect(await countOutbox(database().db, opId)).toBe(1);

    const replay = await rejection(() =>
      acceptInvitation(
        fixture.authorId,
        { token: created.token ?? "", opId: `${fixture.prefix}-op-replay` },
        { db: database().db, now: atSeconds(300) },
      ),
    );
    expect(replay).toEqual({ code: "invite_invalid", status: 410 });
  });

  it("未登录兑换返 401 unauthenticated；并发兑换同一令牌只成功一次", async () => {
    const fixture = await seed("invite-concurrency");
    expect(
      await rejection(() =>
        acceptInvitation(
          null,
          { token: "not-a-token", opId: `${fixture.prefix}-op-anon` },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "unauthenticated", status: 401 });

    const created = await invite(fixture, { opId: `${fixture.prefix}-op-concurrent-create` });
    const token = created.token ?? "";
    const outcomes = await Promise.allSettled([
      acceptInvitation(
        fixture.authorId,
        { token, opId: `${fixture.prefix}-op-concurrent-a` },
        { db: database().db, now: atSeconds(200) },
      ),
      acceptInvitation(
        fixture.authorId,
        { token, opId: `${fixture.prefix}-op-concurrent-b` },
        { db: database().db, now: atSeconds(200) },
      ),
    ]);
    const fulfilled = outcomes.filter((item) => item.status === "fulfilled");
    const rejected = outcomes.filter((item) => item.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const failure = rejected[0];
    if (failure?.status === "rejected") {
      expect(failure.reason).toBeInstanceOf(HttpBoundaryError);
      expect((failure.reason as HttpBoundaryError).code).toBe("invite_invalid");
    }
  });

  it("已是成员只做角色并集，不重复建关系", async () => {
    const fixture = await seed("invite-union");
    const sameRole = await invite(fixture, { role: "AUTHOR", opId: `${fixture.prefix}-op-same` });
    const first = await acceptInvitation(
      fixture.authorId,
      { token: sameRole.token ?? "", opId: `${fixture.prefix}-op-same-accept` },
      { db: database().db, now: atSeconds(200) },
    );
    expect(first.wasAlreadyMember).toBe(true);
    expect(first.roleAdded).toBe(false);
    expect(
      await countMemberRows(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toBe(1);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual(["AUTHOR"]);

    const newRole = await invite(fixture, {
      role: "REVIEWER",
      opId: `${fixture.prefix}-op-new-role`,
    });
    const second = await acceptInvitation(
      fixture.authorId,
      { token: newRole.token ?? "", opId: `${fixture.prefix}-op-new-role-accept` },
      { db: database().db, now: atSeconds(300) },
    );
    expect(second.wasAlreadyMember).toBe(true);
    expect(second.roleAdded).toBe(true);
    expect(
      await countMemberRows(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toBe(2);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual(["AUTHOR", "REVIEWER"]);
  });
});
