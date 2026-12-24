/**
 * 轮次对比只读视图（02 §10 第 4 条、02 §11.1 `MergeRequestRoundsView`）。
 *
 * 每轮段落取该轮 `headRevisionInternal` 指向的分支提交快照：先裁决 MR 可见性，再批量取快照，
 * 只投影非 tombstone 段落（按 `position` 升序），不暴露内部版本值与 `source_id`。
 */
import { and, asc, eq, inArray } from "drizzle-orm";

import { mergeRequestRounds, paragraphVersions } from "@db/schema";
import { actorOf, decideResourceAccess } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";
import { BRANCH_COMMIT_SOURCE } from "@server/repositories";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import type { MergeRequestRoundsView, RoundCompareEntry } from "./dto";
import { loadMrById, loadProjectById } from "./read-store";

async function loadRoundVersionRows(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  headIds: readonly string[],
) {
  if (headIds.length === 0) {
    return [];
  }
  return executor
    .select({
      sourceId: paragraphVersions.sourceId,
      paragraphId: paragraphVersions.paragraphId,
      position: paragraphVersions.position,
      content: paragraphVersions.content,
      isTombstone: paragraphVersions.isTombstone,
    })
    .from(paragraphVersions)
    .where(
      and(
        eq(paragraphVersions.projectId, projectId),
        eq(paragraphVersions.sourceType, BRANCH_COMMIT_SOURCE),
        inArray(paragraphVersions.sourceId, [...headIds]),
      ),
    )
    .orderBy(asc(paragraphVersions.position));
}

function buildRoundEntry(
  row: {
    readonly roundNumber: number;
    readonly headRevisionInternal: string | null;
    readonly createdAt: Date;
    readonly voidedAt: Date | null;
  },
  bySource: ReadonlyMap<
    string,
    Array<{ paragraphId: string; position: number; content: string; isTombstone: boolean }>
  >,
): RoundCompareEntry {
  const snapshot =
    row.headRevisionInternal === null ? [] : (bySource.get(row.headRevisionInternal) ?? []);
  const paragraphs = snapshot
    .filter((item) => !item.isTombstone)
    .sort((left, right) => left.position - right.position)
    .map((item) => ({
      paragraph_id: item.paragraphId,
      position: item.position,
      content: item.content,
    }));
  return {
    round_number: row.roundNumber,
    created_at: row.createdAt.toISOString(),
    voided: row.voidedAt !== null,
    voided_at: row.voidedAt === null ? null : row.voidedAt.toISOString(),
    paragraphs,
  };
}

function groupVersionRowsBySource(rows: Awaited<ReturnType<typeof loadRoundVersionRows>>) {
  const bySource = new Map<string, typeof rows>();
  for (const row of rows) {
    const bucket = bySource.get(row.sourceId);
    if (bucket === undefined) {
      bySource.set(row.sourceId, [row]);
    } else {
      bucket.push(row);
    }
  }
  return bySource;
}

export async function getMrRounds(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<MergeRequestRoundsView> {
  const executor = resolveExecutor(deps);
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const mr = await loadMrById(executor, mrId);
  if (mr === null || mr.row.projectId !== projectId) {
    throw notVisible();
  }
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "review_round",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  const roundRows = await executor
    .select({
      roundNumber: mergeRequestRounds.roundNumber,
      headRevisionInternal: mergeRequestRounds.headRevisionInternal,
      createdAt: mergeRequestRounds.createdAt,
      voidedAt: mergeRequestRounds.voidedAt,
    })
    .from(mergeRequestRounds)
    .where(eq(mergeRequestRounds.mrId, mrId))
    .orderBy(asc(mergeRequestRounds.roundNumber));
  const headIds = [
    ...new Set(
      roundRows
        .map((row) => row.headRevisionInternal)
        .filter((value): value is string => value !== null && value !== ""),
    ),
  ];
  const bySource = groupVersionRowsBySource(
    await loadRoundVersionRows(executor, projectId, headIds),
  );
  return { mr_id: mrId, rounds: roundRows.map((row) => buildRoundEntry(row, bySource)) };
}
