/**
 * 分支命令服务的输入 / 输出契约（02 §3.1）。
 *
 * 响应键集是 02 §11.1 的 `CreateBranchResult` / `BranchCommitResult` 单一事实源。
 */
import type { Database } from "@server/repositories";

export interface BranchCommandDeps {
  readonly db?: Database;
  readonly now?: Date;
  readonly newId?: (prefix: string) => string;
}

export interface CreateBranchInput {
  readonly projectId: string;
  readonly name: string;
}

export interface CreateBranchResult {
  readonly branch_id: string;
  readonly project_id: string;
  readonly name: string;
  readonly owner_id: string;
  readonly abandoned_mark: boolean;
}

export interface CommitParagraphInput {
  readonly paragraph_id: string | null;
  readonly content: string;
}

export interface CommitBranchInput {
  readonly projectId: string;
  readonly branchId: string;
  readonly paragraphs: readonly CommitParagraphInput[];
}

export interface BranchCommitParagraph {
  readonly paragraph_id: string;
  readonly position: number;
  readonly content: string;
}

export interface BranchCommitResult {
  readonly commit_id: string;
  readonly branch_id: string;
  readonly seq: number;
  readonly content_hash: string;
  readonly paragraphs: readonly BranchCommitParagraph[];
}
