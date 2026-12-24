/**
 * 冲突面板双视图投影（01 §5 第 14 行、02 §9、02 §2.1.7、05 §3 #6）。
 * 两版独立 DTO、独立投影路径：受限版在构造阶段就只写入白名单字段，
 * 不存在「先构造全量再删键」的中间对象（02 §9 受限版约束）。
 */
import { computeChangedSets } from "@server/domain";
import type { SnapshotTriple } from "@server/domain";

export type OwnerConflictSegment = {
  readonly paragraph_id: string;
  readonly main_content: string;
  readonly branch_content: string;
  readonly anchor: number;
};
export type AuthorConflictSegment = OwnerConflictSegment;
export type OwnerOtherConflict = { readonly paragraph_id: string; readonly mr_id: string };
export type OwnerSegmentOwner = { readonly paragraph_id: string; readonly owner_id: string };
export type OwnerMainHistoryEntry = {
  readonly version_no: number;
  readonly date_utc: string;
  readonly source_mr_id: string | null;
};
export type AuthorMainHistoryEntry = { readonly version_no: number; readonly date_utc: string };
export type OwnerConflictPanel = {
  readonly scope: "owner_full";
  readonly conflict_segments: readonly OwnerConflictSegment[];
  readonly competing_mr_ids: readonly string[];
  readonly queue_position: number | null;
  readonly other_conflicts: readonly OwnerOtherConflict[];
  readonly segment_owners: readonly OwnerSegmentOwner[];
  readonly main_history: readonly OwnerMainHistoryEntry[];
  readonly resubmit_action: false;
};
export type AuthorConflictPanel = {
  readonly conflict_segments: readonly AuthorConflictSegment[];
  readonly main_history: readonly AuthorMainHistoryEntry[];
  readonly resubmit_action: true;
};
/** 受限版递归禁键扫描的键集：02 §9 禁止列 + 内部/来源标识。 */
export const AUTHOR_RESTRICTED_FORBIDDEN_KEYS: readonly string[] =
  "competing_mr_ids queue_position other_conflicts segment_owners source_mr_id source_id source_type mr_id branch_id author_id owner_id assignee_id collaborator_ids".split(
    " ",
  );
export function findForbiddenKeysDeep(value: unknown, forbiddenKeys: readonly string[]): string[] {
  const forbidden = new Set(forbiddenKeys);
  const hits = new Set<string>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node !== "object" || node === null) {
      continue;
    }
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if (forbidden.has(key)) {
        hits.add(key);
      }
      stack.push(child);
    }
  }
  return [...hits].sort();
}
/** 02 §2.1.7 两侧变更集求交 + 02 §2.1.4 按主干 position 升序。 */
function conflictRows(triple: SnapshotTriple) {
  const changed = computeChangedSets(triple);
  const branchChanged = new Set(changed.branchChangedParagraphIds);
  const current = new Map(triple.current.entries.map((entry) => [entry.paragraphId, entry]));
  const head = new Map(triple.head.entries.map((entry) => [entry.paragraphId, entry]));
  return changed.mainChangedParagraphIds
    .filter((id) => branchChanged.has(id))
    .map((id) => {
      const mainEntry = current.get(id);
      const branchEntry = head.get(id);
      return {
        paragraphId: id,
        mainContent: mainEntry?.content ?? "",
        branchContent: branchEntry?.content ?? "",
        anchor: mainEntry?.position ?? branchEntry?.position ?? 0,
      };
    })
    .sort(
      (left, right) =>
        left.anchor - right.anchor || left.paragraphId.localeCompare(right.paragraphId),
    );
}
/** 主编全量版独立投影：所有键在构造时就固定，不裁剪任何其他 DTO。 */
export function projectOwnerConflictPanel(input: {
  readonly triple: SnapshotTriple;
  readonly mainHistory: readonly OwnerMainHistoryEntry[];
  readonly competing_mr_ids?: readonly string[];
  readonly queue_position?: number | null;
  readonly other_conflicts?: readonly OwnerOtherConflict[];
  readonly segment_owners?: readonly OwnerSegmentOwner[];
}): OwnerConflictPanel {
  const segments = conflictRows(input.triple).map((row) => ({
    paragraph_id: row.paragraphId,
    main_content: row.mainContent,
    branch_content: row.branchContent,
    anchor: row.anchor,
  }));
  return {
    scope: "owner_full",
    conflict_segments: segments,
    competing_mr_ids: [...(input.competing_mr_ids ?? [])],
    queue_position: input.queue_position ?? null,
    other_conflicts: [...(input.other_conflicts ?? [])],
    segment_owners: [...(input.segment_owners ?? [])],
    main_history: input.mainHistory.map((entry) => ({
      version_no: entry.version_no,
      date_utc: entry.date_utc,
      source_mr_id: entry.source_mr_id,
    })),
    resubmit_action: false,
  };
}
/** 发起人受限版独立投影：白名单键逐个构造，不接收也不裁剪全量 DTO。 */
export function projectAuthorConflictPanel(input: {
  readonly triple: SnapshotTriple;
  readonly mainHistory: readonly AuthorMainHistoryEntry[];
}): AuthorConflictPanel {
  const segments = conflictRows(input.triple).map((row) => ({
    paragraph_id: row.paragraphId,
    main_content: row.mainContent,
    branch_content: row.branchContent,
    anchor: row.anchor,
  }));
  return {
    conflict_segments: segments,
    main_history: input.mainHistory.map((entry) => ({
      version_no: entry.version_no,
      date_utc: entry.date_utc,
    })),
    resubmit_action: true,
  };
}
