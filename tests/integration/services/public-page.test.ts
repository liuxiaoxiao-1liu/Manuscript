/**
 * 公开页读取的集成测试（01 §5 公开页、02 §10、02 §2.1.8、05 §3.2 C3）。
 *
 * 覆盖：免登录可读、只渲染当前 main_revision 版本、墓碑不外泄、position 顺序、
 * 键集白名单（无分支/评论/历史/自审/成员字段）、slug 缺失 404、归档项目仍可读（02 §8）。
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  branches,
  mainRevisions,
  mergeRequests,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
import {
  APPROVED_SELF,
  AUTHOR_ROLE,
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  insertSnapshot,
} from "@server/repositories";
import type { Database } from "@server/repositories";
import { getPublicProject } from "@server/services";

import { acquireContentLock, activeEntry, snapshotOf, tombstoneEntry } from "../content/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

function createPrefix(label: string): string {
  return `it-svc-public-${label}-${randomUUID()}`;
}

interface PublicScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly token1: string;
  readonly token2: string;
  readonly currentVersionNo: number;
  readonly branchName: string;
  readonly userDisplayName: string;
  readonly paragraph0: string;
  readonly paragraph1: string;
  readonly paragraph2: string;
}

const UPDATED_AT = new Date("2026-02-03T04:05:06.000Z");

async function seedPublicScenario(
  db: Database,
  prefix: string,
  options: { readonly archived?: boolean; readonly revisionBase?: number } = {},
): Promise<PublicScenario> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const name = `${prefix} 公开项目`;
  const intro = `${prefix} 公开简介`;
  const token1 = `${prefix}-token-1`;
  const token2 = `${prefix}-token-2`;
  // 02 §2.1.1 的唯一索引不含 project_id：两个项目不能共用同一 source_id，
  // 因此归档场景用不同的 seq 段（现状缺陷已记入交付说明）。
  const base = options.revisionBase ?? 0;
  const previousSeq = base + 1;
  const currentSeq = base + 2;

  await db.insert(projects).values({
    id: projectId,
    slug,
    name,
    intro,
    mainRevisionSeq: currentSeq,
    mainRevisionToken: token2,
    archivedAt: options.archived === true ? new Date("2026-02-04T00:00:00.000Z") : null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: UPDATED_AT,
  });

  await db.insert(mainRevisions).values([
    {
      projectId,
      seq: previousSeq,
      token: token1,
      versionNo: previousSeq,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    {
      projectId,
      seq: currentSeq,
      token: token2,
      versionNo: currentSeq,
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    },
  ]);

  const paragraphIds = await db.transaction(async (tx) => {
    const allocated = await allocateParagraphIds(tx, { projectId, count: 3 });
    const [p0, p1, p2] = allocated;
    if (p0 === undefined || p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    await insertSnapshot(tx, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: String(previousSeq),
      snapshot: snapshotOf([activeEntry(p0, 0, "旧版第一段"), activeEntry(p1, 1, "旧版第二段")]),
    });
    // 打乱数组顺序：验证已合并主干只按 position 升序渲染（05 §3.2 C3）。
    await insertSnapshot(tx, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: String(currentSeq),
      snapshot: snapshotOf([
        activeEntry(p2, 2, "当前第三段"),
        activeEntry(p0, 0, "当前第一段"),
        tombstoneEntry(p1, 1),
      ]),
    });
    return { p0, p1, p2 };
  });

  // 造一组分支 / 自审 MR / 成员数据，用于证明公开页键集与内容 不包含这些信息。
  const userId = `${prefix}-user-author`;
  const userDisplayName = `${prefix}-member-display-name`;
  await db.insert(users).values({
    id: userId,
    emailNormalized: `${userId}@example.test`,
    passwordHash: "argon2id$test",
    displayName: userDisplayName,
    emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  await db.insert(projectMembers).values({
    projectId,
    userId,
    role: AUTHOR_ROLE,
    joinedAt: new Date("2026-01-01T00:00:00.000Z"),
  });

  const branchId = `${prefix}-branch`;
  const branchName = `${prefix}-branch-name`;
  await db.insert(branches).values({
    id: branchId,
    projectId,
    ownerId: userId,
    name: branchName,
    abandonedMark: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  await db.insert(mergeRequests).values({
    id: `${prefix}-mr`,
    projectId,
    authorId: userId,
    branchId,
    status: APPROVED_SELF,
    roundNumber: 1,
    wasSelfReview: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });

  return {
    prefix,
    projectId,
    slug,
    name,
    intro,
    token1,
    token2,
    currentVersionNo: currentSeq,
    branchName,
    userDisplayName,
    paragraph0: paragraphIds.p0,
    paragraph1: paragraphIds.p1,
    paragraph2: paragraphIds.p2,
  };
}

async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    await handle.pool.query(`delete from "public"."paragraph_versions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."paragraphs" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."merge_requests" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branches" where project_id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."main_revisions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(
      `delete from "public"."member_removal_events" where project_id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."project_members" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."projects" where id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."users" where id like $1`, [pattern]);
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

function collectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, out);
    }
    return out;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      collectKeys(child, out);
    }
  }
  return out;
}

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

suite("公开页：已合并主干渲染与键集白名单", () => {
  const prefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: PublicScenario;
  let archived: PublicScenario;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  const deps = () => ({ executor: database().db });

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupPrefix(handle, prefix);
    await cleanupPrefix(handle, archivedPrefix);
    scenario = await seedPublicScenario(database().db, prefix);
    archived = await seedPublicScenario(database().db, archivedPrefix, {
      archived: true,
      revisionBase: 2,
    });
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await cleanupPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
  }, 60_000);

  it("未登录可读：只返回当前主干版本快照，按 position 升序且不含墓碑", async () => {
    const page = await getPublicProject(scenario.slug, deps());

    expect(page).toEqual({
      slug: scenario.slug,
      name: scenario.name,
      intro: scenario.intro,
      version_no: scenario.currentVersionNo,
      main_revision_token: scenario.token2,
      updated_at: "2026-02-03T04:05:06.000Z",
      revision_token: scenario.token2,
      paragraphs: [
        { paragraph_id: scenario.paragraph0, position: 0, content: "当前第一段" },
        { paragraph_id: scenario.paragraph2, position: 2, content: "当前第三段" },
      ],
    });
    expect(page.paragraphs.map((item) => item.position)).toEqual([0, 2]);
    expect(page.paragraphs.some((item) => item.paragraph_id === scenario.paragraph1)).toBe(false);
    expect(Object.keys(page).sort()).toEqual([
      "intro",
      "main_revision_token",
      "name",
      "paragraphs",
      "revision_token",
      "slug",
      "updated_at",
      "version_no",
    ]);
  });

  it("键集与序列化内容不暴露分支、评论、历史、自审标记与成员姓名", async () => {
    const page = await getPublicProject(scenario.slug, deps());
    const keys = collectKeys(page);

    const forbiddenKeys = [
      "is_tombstone",
      "content_hash",
      "source_id",
      "source_type",
      "branch_id",
      "branch",
      "comments",
      "comment",
      "history",
      "self_review",
      "was_self_review",
      "members",
      "member",
      "author_id",
      "assignee_id",
      "collaborator_ids",
      "owner_id",
      "mr_id",
      "status",
      "round_number",
      "close_reason",
    ];
    for (const forbidden of forbiddenKeys) {
      expect(keys).not.toContain(forbidden);
    }

    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain("旧版第一段");
    expect(serialized).not.toContain(scenario.branchName);
    expect(serialized).not.toContain(scenario.userDisplayName);
    expect(serialized).not.toContain(scenario.paragraph1);
  });

  it("slug 不存在返 404 not_found", async () => {
    const result = await rejection(() =>
      getPublicProject(`${scenario.prefix}-missing-slug`, deps()),
    );
    expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
  });

  it("归档项目的公开页仍可读（02 §8）", async () => {
    const page = await getPublicProject(archived.slug, deps());
    expect(page.slug).toBe(archived.slug);
    expect(page.main_revision_token).toBe(archived.token2);
    expect(page.version_no).toBe(archived.currentVersionNo);
    expect(page.paragraphs.map((item) => item.position)).toEqual([0, 2]);
  });
});
