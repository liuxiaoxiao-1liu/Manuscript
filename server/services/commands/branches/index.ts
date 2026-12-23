/**
 * 分支命令服务出口（事务编排，不含 HTTP）。
 *
 * 权威规则：01 §5.3、§8、§9 第 17–19 项；02 §2.1.5、§3.1、§11。
 */
export { createBranch } from "./create-branch";
export { commitBranch } from "./commit-branch";
export type {
  BranchCommandDeps,
  BranchCommitParagraph,
  BranchCommitResult,
  CommitBranchInput,
  CommitParagraphInput,
  CreateBranchInput,
  CreateBranchResult,
} from "./types";
