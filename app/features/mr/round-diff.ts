// 轮次对比的纯函数差异计算（03 §5.4、§8）：只按 paragraph_id 对齐，position 仅作展示顺序。

export type RoundDiffKind = "added" | "removed" | "changed" | "unchanged";

export interface RoundParagraphLike {
  readonly paragraph_id: string;
  readonly content: string;
}

export interface RoundDiffEntry {
  readonly paragraph_id: string;
  readonly kind: RoundDiffKind;
  readonly before: string | null;
  readonly after: string | null;
}

export const diffRounds = (
  previous: readonly RoundParagraphLike[],
  current: readonly RoundParagraphLike[],
): RoundDiffEntry[] => {
  const beforeMap = new Map(previous.map((item) => [item.paragraph_id, item.content]));
  const afterMap = new Map(current.map((item) => [item.paragraph_id, item.content]));
  const entries: RoundDiffEntry[] = [];

  for (const item of current) {
    const before = beforeMap.get(item.paragraph_id);
    if (before === undefined) {
      entries.push({
        paragraph_id: item.paragraph_id,
        kind: "added",
        before: null,
        after: item.content,
      });
    } else if (before !== item.content) {
      entries.push({
        paragraph_id: item.paragraph_id,
        kind: "changed",
        before,
        after: item.content,
      });
    } else {
      entries.push({
        paragraph_id: item.paragraph_id,
        kind: "unchanged",
        before,
        after: item.content,
      });
    }
  }

  for (const item of previous) {
    if (!afterMap.has(item.paragraph_id)) {
      entries.push({
        paragraph_id: item.paragraph_id,
        kind: "removed",
        before: item.content,
        after: null,
      });
    }
  }
  return entries;
};
