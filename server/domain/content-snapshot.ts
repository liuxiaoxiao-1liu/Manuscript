/**
 * 内容快照纯函数（02 §2.1）。
 *
 * 本模块只做归一化、哈希、变更集与合并结果计算；不读写数据库，不判定状态转移，
 * 也不产出业务错误码（01 §8 只约束 HTTP 层）。输入非法说明调用方违反了
 * 02 §2.1 的结构约束，直接抛错，由上层在写入事务前暴露问题。
 */
import { createHash } from "node:crypto";

/** 02 §2.1.1：`paragraph_versions` 一行在内存中的投影。 */
export interface ParagraphSnapshotEntry {
  readonly paragraphId: string;
  readonly position: number;
  readonly content: string;
  readonly contentHash: string;
  readonly isTombstone: boolean;
}

/** 02 §2.1.5：分支与主干都写全量快照，缺失段落不占行。 */
export interface ContentSnapshot {
  readonly entries: readonly ParagraphSnapshotEntry[];
}

/** 三个快照的组合：T7 / T8 / T10 / T11 共用同一组输入（02 §2.1.7）。 */
export interface SnapshotTriple {
  readonly base: ContentSnapshot;
  readonly current: ContentSnapshot;
  readonly head: ContentSnapshot;
}

export interface ChangedSets {
  readonly mainChangedParagraphIds: readonly string[];
  readonly branchChangedParagraphIds: readonly string[];
}

/** 快照结构违反 02 §2.1 时抛出，不映射为业务码。 */
export class InvalidSnapshotError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSnapshotError";
  }
}

const TOMBSTONE_CONTENT = "";
const LINE_SEPARATOR = "\n";

/** 02 §2.1.3：只统一换行；不折叠空白、不做 Unicode 归一化、不裁剪首尾。 */
export const normalizeContent = (content: string): string =>
  content.replaceAll("\r\n", "\n").replaceAll("\r", "\n");

/** 02 §2.1.3：`lower(hex(sha256(UTF-8 bytes)))`，输入是归一化后的正文。 */
export const computeContentHash = (content: string): string =>
  createHash("sha256").update(normalizeContent(content), "utf8").digest("hex");

/** tombstone 行固定写入空串的哈希（02 §2.1.1、§2.1.3）。 */
export const EMPTY_CONTENT_HASH = computeContentHash(TOMBSTONE_CONTENT);

/** 02 §2.1.3：冲突键是二元组，单独比较 `contentHash` 会把「删除」与「空正文」看成相同。 */
export type ContentKey = readonly [isTombstone: boolean, contentHash: string];

const MISSING_KEY: ContentKey = [true, EMPTY_CONTENT_HASH];

/** 02 §2.1.7：缺失段落取 tombstone 键，使「从未存在」与「已删除」不可区分。 */
export const contentKey = (entry: ParagraphSnapshotEntry | undefined): ContentKey =>
  entry === undefined ? MISSING_KEY : [entry.isTombstone, entry.contentHash];

const keyOf = (entry: ParagraphSnapshotEntry | undefined): string => {
  const [isTombstone, contentHash] = contentKey(entry);
  return `${isTombstone ? "1" : "0"}:${contentHash}`;
};

const assertEntry = (entry: ParagraphSnapshotEntry): void => {
  if (entry.paragraphId.length === 0) {
    throw new InvalidSnapshotError("paragraphId 不能为空串");
  }
  if (!Number.isInteger(entry.position) || entry.position < 0) {
    throw new InvalidSnapshotError(`position 必须是非负整数：${entry.paragraphId}`);
  }
  if (!entry.isTombstone) {
    if (entry.contentHash !== computeContentHash(entry.content)) {
      throw new InvalidSnapshotError(`contentHash 与 content 不一致：${entry.paragraphId}`);
    }
    return;
  }
  if (entry.content !== TOMBSTONE_CONTENT) {
    throw new InvalidSnapshotError(`tombstone 段落 content 必须为空串：${entry.paragraphId}`);
  }
  if (entry.contentHash !== EMPTY_CONTENT_HASH) {
    throw new InvalidSnapshotError(
      `tombstone 段落 contentHash 必须是空串哈希：${entry.paragraphId}`,
    );
  }
};

/** 02 §2.1.1 / §2.1.4：同源内 `paragraph_id` 唯一，`position` 从 0 连续且不重复。 */
export const assertContentSnapshot = (snapshot: ContentSnapshot): void => {
  const paragraphIds = new Set<string>();
  const positions = new Set<number>();
  for (const entry of snapshot.entries) {
    assertEntry(entry);
    if (paragraphIds.has(entry.paragraphId)) {
      throw new InvalidSnapshotError(`paragraphId 重复：${entry.paragraphId}`);
    }
    if (positions.has(entry.position)) {
      throw new InvalidSnapshotError(`position 重复：${entry.position}`);
    }
    paragraphIds.add(entry.paragraphId);
    positions.add(entry.position);
  }
  const rowCount = snapshot.entries.length;
  for (const position of positions) {
    if (position >= rowCount) {
      throw new InvalidSnapshotError(`position 必须是 0…${rowCount - 1}，实际为 ${position}`);
    }
  }
};

/** 02 §2.1.4：渲染、聚合与合并骨架一律按 `position` 升序。 */
const sortedEntries = (snapshot: ContentSnapshot): readonly ParagraphSnapshotEntry[] =>
  [...snapshot.entries].sort((left, right) => left.position - right.position);

const indexById = (snapshot: ContentSnapshot): ReadonlyMap<string, ParagraphSnapshotEntry> => {
  const index = new Map<string, ParagraphSnapshotEntry>();
  for (const entry of snapshot.entries) {
    index.set(entry.paragraphId, entry);
  }
  return index;
};

/** 02 §2.1.3：按 `position` 升序拼 `paragraph_id:is_tombstone:content_hash`，再用 LF 连接取 SHA-256。 */
export const aggregateContentHash = (snapshot: ContentSnapshot): string => {
  assertContentSnapshot(snapshot);
  const payload = sortedEntries(snapshot)
    .map((entry) => `${entry.paragraphId}:${String(entry.isTombstone)}:${entry.contentHash}`)
    .join(LINE_SEPARATOR);
  return createHash("sha256").update(payload, "utf8").digest("hex");
};

/** 02 §2.1.7：两侧变更集各自与 base 比较；交集才是冲突集，不是共有段落集。 */
export const computeChangedSets = (input: SnapshotTriple): ChangedSets => {
  assertContentSnapshot(input.base);
  assertContentSnapshot(input.current);
  assertContentSnapshot(input.head);
  const base = indexById(input.base);
  const current = indexById(input.current);
  const head = indexById(input.head);
  const paragraphIds = new Set<string>([...base.keys(), ...current.keys(), ...head.keys()]);
  const mainChanged: string[] = [];
  const branchChanged: string[] = [];
  for (const paragraphId of paragraphIds) {
    const baseKey = keyOf(base.get(paragraphId));
    if (keyOf(current.get(paragraphId)) !== baseKey) {
      mainChanged.push(paragraphId);
    }
    if (keyOf(head.get(paragraphId)) !== baseKey) {
      branchChanged.push(paragraphId);
    }
  }
  return {
    mainChangedParagraphIds: mainChanged.sort(),
    branchChangedParagraphIds: branchChanged.sort(),
  };
};

/** 02 §2.1.4：写入前重排 `position`，不保留空洞，数组顺序不影响结果。 */
export const buildBranchSnapshot = (
  entries: readonly ParagraphSnapshotEntry[],
): ContentSnapshot => {
  assertContentSnapshot({ entries });
  const ordered = [...entries].sort((left, right) => left.position - right.position);
  return { entries: ordered.map((entry, index) => ({ ...entry, position: index })) };
};

/**
 * 02 §2.1.5 规则 4：仅存在于 current 的段落按锚点分组。
 * 锚点是 current 中紧邻其前、且存在于 head 的段落；没有锚点归入 `null` 桶（置顶）。
 */
const planInsertions = (
  current: readonly ParagraphSnapshotEntry[],
  headIds: ReadonlySet<string>,
): ReadonlyMap<string | null, readonly ParagraphSnapshotEntry[]> => {
  const buckets = new Map<string | null, ParagraphSnapshotEntry[]>();
  for (let index = 0; index < current.length; index += 1) {
    const entry = current[index];
    if (entry === undefined || headIds.has(entry.paragraphId)) {
      continue;
    }
    let anchorId: string | null = null;
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const candidate = current[cursor];
      if (candidate !== undefined && headIds.has(candidate.paragraphId)) {
        anchorId = candidate.paragraphId;
        break;
      }
    }
    const bucket = buckets.get(anchorId);
    if (bucket === undefined) {
      buckets.set(anchorId, [entry]);
    } else {
      bucket.push(entry);
    }
  }
  return buckets;
};

/** 02 §2.1.5 规则 1–5：head 顺序为骨架，未变更取 current 防回滚，主干新增按锚点插入。 */
export const buildMergedSnapshot = (input: SnapshotTriple): ContentSnapshot => {
  const { current, head } = input;
  // 02 §2.1.5 规则 2：分支侧变更集取自 base / head，与主干是否改动无关；三份快照的结构由它一并校验。
  const branchChanged = new Set(computeChangedSets(input).branchChangedParagraphIds);
  const currentIndex = indexById(current);
  const headOrdered = sortedEntries(head);
  const headIds = new Set(headOrdered.map((entry) => entry.paragraphId));
  // 规则 1–3：骨架顺序取 head；分支改过取 head，未改取 current。
  // 合成输入中 current 缺该行时退回 head：此时两侧键相同，取 head 不改变「有无变化」的语义。
  const skeleton = headOrdered.map((entry) =>
    branchChanged.has(entry.paragraphId) ? entry : (currentIndex.get(entry.paragraphId) ?? entry),
  );
  const insertions = planInsertions(sortedEntries(current), headIds);
  const merged: ParagraphSnapshotEntry[] = [];
  const append = (entry: ParagraphSnapshotEntry): void => {
    merged.push({ ...entry, position: merged.length });
  };
  for (const entry of insertions.get(null) ?? []) {
    append(entry);
  }
  for (const entry of skeleton) {
    append(entry);
    for (const inserted of insertions.get(entry.paragraphId) ?? []) {
      append(inserted);
    }
  }
  const snapshot: ContentSnapshot = { entries: merged };
  assertContentSnapshot(snapshot);
  return snapshot;
};
