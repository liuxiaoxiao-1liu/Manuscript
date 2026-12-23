/**
 * 邀请失败口径统一（02 §7）：过期、撤销、已用、身份不符、邮箱未验证都返 410 invite_invalid。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { HttpBoundaryError, errorHttpStatus } from "@server/http";
import {
  acceptInvitation,
  createInvitation,
  revokeInvitation,
} from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupCommandPrefix,
  createCommandPrefix,
  expireInvitation,
  findInvitationRow,
  listActiveRolesForUser,
  markInvitationUsed,
  seedProject,
  type SeedProjectResult,
} from "./support/fixtures";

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

suite("邀请兑换失败口径", () => {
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
      readonly normalizedValue?: string;
      readonly opId: string;
    },
  ) {
    return createInvitation(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        role: "AUTHOR",
        identityType: "email",
        normalizedValue: overrides.normalizedValue ?? `${fixture.authorId}@example.test`,
        expiresInHours: 24,
        opId: overrides.opId,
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

  it("失败统一 410 invite_invalid：过期、撤销、已用、身份不符、邮箱未验证", async () => {
    const fixture = await seed("invite-failures");

    const expired = await invite(fixture, { opId: `${fixture.prefix}-op-expired` });
    await expireInvitation(database().db, expired.invitationId);
    expect(
      await rejection(() =>
        acceptInvitation(
          fixture.authorId,
          { token: expired.token ?? "", opId: `${fixture.prefix}-op-expired-accept` },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "invite_invalid", status: 410 });

    const revoked = await invite(fixture, { opId: `${fixture.prefix}-op-revoked` });
    const revokeResult = await revokeInvitation(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        invitationId: revoked.invitationId,
        opId: `${fixture.prefix}-op-revoke`,
      },
      { db: database().db, now: atSeconds(150) },
    );
    expect(revokeResult.revoked).toBe(true);
    expect(
      (await findInvitationRow(database().db, revoked.invitationId))?.revokedAt,
    ).not.toBeNull();
    expect(
      await rejection(() =>
        acceptInvitation(
          fixture.authorId,
          { token: revoked.token ?? "", opId: `${fixture.prefix}-op-revoked-accept` },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "invite_invalid", status: 410 });

    const used = await invite(fixture, { opId: `${fixture.prefix}-op-used` });
    await markInvitationUsed(database().db, used.invitationId);
    expect(
      await rejection(() =>
        acceptInvitation(
          fixture.authorId,
          { token: used.token ?? "", opId: `${fixture.prefix}-op-used-accept` },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "invite_invalid", status: 410 });

    const mismatch = await invite(fixture, {
      normalizedValue: `${fixture.outsiderId}@example.test`,
      opId: `${fixture.prefix}-op-mismatch`,
    });
    expect(
      await rejection(() =>
        acceptInvitation(
          fixture.authorId,
          { token: mismatch.token ?? "", opId: `${fixture.prefix}-op-mismatch-accept` },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "invite_invalid", status: 410 });

    const unverifiedFixture = await seed("invite-unverified", {
      authorVerified: false,
      includeAuthor: false,
    });
    const unverified = await invite(unverifiedFixture, {
      opId: `${unverifiedFixture.prefix}-op-unverified`,
    });
    expect(
      await rejection(() =>
        acceptInvitation(
          unverifiedFixture.authorId,
          {
            token: unverified.token ?? "",
            opId: `${unverifiedFixture.prefix}-op-unverified-accept`,
          },
          { db: database().db, now: atSeconds(200) },
        ),
      ),
    ).toEqual({ code: "invite_invalid", status: 410 });
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: unverifiedFixture.projectId,
        userId: unverifiedFixture.authorId,
      }),
    ).toEqual([]);
  });
});
