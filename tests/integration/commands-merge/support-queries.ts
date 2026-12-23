/**
 * 合并链路集成测试的读回断言与清理原语（07 §10）。
 */
import { and, asc, eq, like } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import type { EventType } from "@contracts/enums";
import {
  mainRevisions,
  mergeIdempotency,
  mergeRequestRounds,
  notificationOutbox,
  notifications,
  projects,
} from "@db/schema";
import type { Database, MergeRequestRow, NotificationRow } from "@server/repositories";
import { MAIN_REVISION_SOURCE, getMr, listBySource } from "@server/repositories";

export async function mrRow(db: Database, mrId: string): Promise<MergeRequestRow | null> {
  return getMr(db, mrId);
}

export async function roundRows(
  db: Database,
  mrId: string,
): Promise<
  {
    readonly roundNumber: number;
    readonly voidedAt: Date | null;
    readonly voidedByEvent: string | null;
  }[]
> {
  return db
    .select({
      roundNumber: mergeRequestRounds.roundNumber,
      voidedAt: mergeRequestRounds.voidedAt,
      voidedByEvent: mergeRequestRounds.voidedByEvent,
    })
    .from(mergeRequestRounds)
    .where(eq(mergeRequestRounds.mrId, mrId))
    .orderBy(asc(mergeRequestRounds.roundNumber));
}

export async function projectNotifications(
  db: Database,
  projectId: string,
): Promise<NotificationRow[]> {
  return db
    .select({
      id: notifications.id,
      userId: notifications.userId,
      projectId: notifications.projectId,
      eventType: notifications.eventType,
      resourceType: notifications.resourceType,
      resourceId: notifications.resourceId,
      occurredAt: notifications.occurredAt,
      read: notifications.read,
      permanent: notifications.permanent,
    })
    .from(notifications)
    .where(eq(notifications.projectId, projectId));
}

export async function notificationRecipients(
  db: Database,
  projectId: string,
  eventType: EventType,
): Promise<string[]> {
  const rows = await projectNotifications(db, projectId);
  return rows
    .filter((row) => row.eventType === eventType)
    .map((row) => row.userId)
    .sort();
}

export async function projectOutboxRows(
  db: Database,
  projectId: string,
): Promise<{ readonly opId: string; readonly payload: Record<string, unknown> }[]> {
  return db
    .select({ opId: notificationOutbox.opId, payload: notificationOutbox.payload })
    .from(notificationOutbox)
    .where(like(notificationOutbox.opId, `${projectId}%`));
}

export async function projectPointer(
  db: Database,
  projectId: string,
): Promise<{ readonly seq: number; readonly token: string } | null> {
  const rows = await db
    .select({ seq: projects.mainRevisionSeq, token: projects.mainRevisionToken })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function mainRevisionRows(
  db: Database,
  projectId: string,
): Promise<{ readonly seq: number; readonly token: string; readonly versionNo: number }[]> {
  return db
    .select({
      seq: mainRevisions.seq,
      token: mainRevisions.token,
      versionNo: mainRevisions.versionNo,
    })
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId))
    .orderBy(asc(mainRevisions.seq));
}

export async function mainSnapshotRows(
  db: Database,
  projectId: string,
  seq: number,
): Promise<
  {
    readonly paragraphId: string;
    readonly position: number;
    readonly content: string;
    readonly isTombstone: boolean;
  }[]
> {
  return listBySource(db, {
    projectId,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(seq),
  });
}

export async function idempotencyRow(
  db: Database,
  mrId: string,
  clientRequestId: string,
): Promise<Record<string, unknown> | null> {
  const rows = await db
    .select({ resultJson: mergeIdempotency.resultJson })
    .from(mergeIdempotency)
    .where(
      and(eq(mergeIdempotency.mrId, mrId), eq(mergeIdempotency.clientRequestId, clientRequestId)),
    )
    .limit(1);
  return rows[0]?.resultJson ?? null;
}

export async function cleanupMergePrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    await handle.pool.query(`delete from "public"."invitations" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."merge_idempotency" where mr_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."merge_request_rounds" where mr_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(
      `delete from "public"."merge_request_collaborators" where mr_id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."notification_outbox" where op_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(
      `delete from "public"."notifications" where project_id like $1 or user_id like $1 or id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."merge_requests" where id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."paragraph_versions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."paragraphs" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."main_revisions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branch_commits" where branch_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branches" where project_id like $1`, [pattern]);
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
