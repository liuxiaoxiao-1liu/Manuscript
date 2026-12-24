import { randomUUID } from "node:crypto";

import { and, asc, eq, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { SOURCE_TYPE } from "../../contracts/enums";
import { paragraphVersions } from "../../db/schema";
import { assertContentSnapshot, type ContentSnapshot } from "../domain/content-snapshot";
import type { Executor, Transaction } from "./db-types";

// D-10：来源类型只从 contracts 生成物取，不手写第二份。
export type SourceType = (typeof SOURCE_TYPE)[number];
export const [BRANCH_COMMIT_SOURCE, MAIN_REVISION_SOURCE] = SOURCE_TYPE;

const paragraphVersionColumns = {
  id: paragraphVersions.id,
  projectId: paragraphVersions.projectId,
  paragraphId: paragraphVersions.paragraphId,
  sourceType: paragraphVersions.sourceType,
  sourceId: paragraphVersions.sourceId,
  position: paragraphVersions.position,
  content: paragraphVersions.content,
  contentHash: paragraphVersions.contentHash,
  isTombstone: paragraphVersions.isTombstone,
  createdAt: paragraphVersions.createdAt,
} as const;

export interface ParagraphVersionRow {
  readonly id: string;
  readonly projectId: string;
  readonly paragraphId: string;
  readonly sourceType: SourceType;
  readonly sourceId: string;
  readonly position: number;
  readonly content: string;
  readonly contentHash: string;
  readonly isTombstone: boolean;
  readonly createdAt: Date;
}

export interface SourceSnapshotKey {
  readonly projectId: string;
  readonly sourceType: SourceType;
  readonly sourceId: string;
}

export interface InsertSnapshotInput extends SourceSnapshotKey {
  readonly snapshot: ContentSnapshot;
}

// 02 §2.1.5：内容行只在写入事务内批量落库；单条多值 INSERT，禁止逐段循环（07 §8.2）。
// 本模块只暴露 INSERT 与读原语，不提供 update / delete（02 §2.1.6）。
export async function insertSnapshot(
  transaction: Transaction,
  input: InsertSnapshotInput,
): Promise<ParagraphVersionRow[]> {
  assertContentSnapshot(input.snapshot);
  if (input.snapshot.entries.length === 0) {
    return [];
  }
  const values = input.snapshot.entries.map((entry) => ({
    id: randomUUID(),
    projectId: input.projectId,
    paragraphId: entry.paragraphId,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    position: entry.position,
    content: entry.content,
    contentHash: entry.contentHash,
    isTombstone: entry.isTombstone,
  }));
  const rows = await transaction
    .insert(paragraphVersions)
    .values(values)
    .returning(paragraphVersionColumns);
  return [...rows].sort((left, right) => left.position - right.position);
}

// 02 §2.1.8：按来源取全量且按 position 升序；所有查询必须带 project_id（02 §2.1.1）。
export async function listBySource(
  executor: Executor,
  key: SourceSnapshotKey,
): Promise<ParagraphVersionRow[]> {
  return executor
    .select(paragraphVersionColumns)
    .from(paragraphVersions)
    .where(
      and(
        eq(paragraphVersions.projectId, key.projectId),
        eq(paragraphVersions.sourceType, key.sourceType),
        eq(paragraphVersions.sourceId, key.sourceId),
      ),
    )
    .orderBy(asc(paragraphVersions.position));
}

export interface SourceKey {
  readonly sourceType: SourceType;
  readonly sourceId: string;
}

/**
 * 02 §2.1.7：一次取多份来源快照（base / current / head），避免按来源串行查询。
 * 返回按 (sourceType, sourceId) 分组的行，组内按 position 升序。
 */
export async function listBySources(
  executor: Executor,
  projectId: string,
  keys: readonly SourceKey[],
): Promise<Map<string, ParagraphVersionRow[]>> {
  const grouped = new Map<string, ParagraphVersionRow[]>();
  const unique = new Map<string, SourceKey>();
  for (const key of keys) {
    unique.set(`${key.sourceType}\u0000${key.sourceId}`, key);
  }
  if (unique.size === 0) {
    return grouped;
  }
  const conditions: SQL[] = [];
  for (const key of unique.values()) {
    conditions.push(
      and(
        eq(paragraphVersions.sourceType, key.sourceType),
        eq(paragraphVersions.sourceId, key.sourceId),
      ) as SQL,
    );
  }
  const rows = await executor
    .select(paragraphVersionColumns)
    .from(paragraphVersions)
    .where(and(eq(paragraphVersions.projectId, projectId), or(...conditions)))
    .orderBy(asc(paragraphVersions.position));
  for (const row of rows) {
    const mapKey = `${row.sourceType}\u0000${row.sourceId}`;
    const bucket = grouped.get(mapKey);
    if (bucket === undefined) {
      grouped.set(mapKey, [row]);
    } else {
      bucket.push(row);
    }
  }
  return grouped;
}

export interface ParagraphVersionsKey {
  readonly projectId: string;
  readonly paragraphId: string;
  readonly sourceType: SourceType;
}

// 02 §2.1.8：按段落找版本，`ORDER BY source_id`；评论锚点与冲突定位共用。
export async function listByParagraph(
  executor: Executor,
  key: ParagraphVersionsKey,
): Promise<ParagraphVersionRow[]> {
  return executor
    .select(paragraphVersionColumns)
    .from(paragraphVersions)
    .where(
      and(
        eq(paragraphVersions.projectId, key.projectId),
        eq(paragraphVersions.paragraphId, key.paragraphId),
        eq(paragraphVersions.sourceType, key.sourceType),
      ),
    )
    .orderBy(asc(paragraphVersions.sourceId));
}
