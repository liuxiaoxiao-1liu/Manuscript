// 分支提交编辑器的段落变换纯函数。数组顺序即提交的 position（02 §3.1、03 §5.1）；
// 新段落 paragraph_id 为 null，由服务端分配；移除即从提交数组省略，由服务端写墓碑。

import type { BranchParagraph } from "../../shared/api/types";
import type { CommitParagraph } from "./requests";

export interface ParagraphDraft {
  readonly paragraph_id: string | null;
  readonly content: string;
  /** 编辑器本地稳定 key：删除中间段落后不随索引漂移，避免 DOM/焦点错位。 */
  readonly key: string;
}

const existingKey = (paragraphId: string): string => `existing:${paragraphId}`;

const nextNewKey = (drafts: readonly ParagraphDraft[]): string => {
  const used = new Set(drafts.map((draft) => draft.key));
  let index = 0;
  while (used.has(`new:${String(index)}`)) {
    index += 1;
  }
  return `new:${String(index)}`;
};

/** 依据分支详情 paragraphs[] 初始化编辑器段落列表（只取 paragraph_id 与 content）。 */
export const createParagraphDrafts = (
  paragraphs: readonly Pick<BranchParagraph, "paragraph_id" | "content">[],
): ParagraphDraft[] =>
  paragraphs.map((paragraph) => ({
    paragraph_id: paragraph.paragraph_id,
    content: paragraph.content,
    key: existingKey(paragraph.paragraph_id),
  }));

/** 在末尾新增一个空段落，paragraph_id 为 null 表示新段落。 */
export const addParagraphDraft = (drafts: readonly ParagraphDraft[]): ParagraphDraft[] => [
  ...drafts,
  { paragraph_id: null, content: "", key: nextNewKey(drafts) },
];

/** 按索引编辑段落正文；索引越界时原样返回。 */
export const editParagraphDraft = (
  drafts: readonly ParagraphDraft[],
  index: number,
  content: string,
): ParagraphDraft[] =>
  drafts.map((draft, current) => (current === index ? { ...draft, content } : draft));

/** 按索引移除段落；索引越界时原样返回。 */
export const removeParagraphDraft = (
  drafts: readonly ParagraphDraft[],
  index: number,
): ParagraphDraft[] => drafts.filter((_, current) => current !== index);

/** 转为提交体段落数组；数组顺序即 position，不做本地合并或重排。 */
export const toCommitParagraphs = (drafts: readonly ParagraphDraft[]): CommitParagraph[] =>
  drafts.map((draft) => ({
    paragraph_id: draft.paragraph_id,
    content: draft.content,
  }));
