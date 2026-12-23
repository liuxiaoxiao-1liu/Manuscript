import { CLOSE_REASON, ERROR_CODE, MR_STATUS, PROJECT_ROLE } from "../../contracts/enums";
import type { CloseReason, CloseReasonValue, ErrorCode, MrStatus } from "../../contracts/enums";

// D-10：枚举值只来自 contracts 生成物。这里的解构只做「按契约顺序绑定命名常量」，
// 不复制也不改写任何取值；取值与语义由 tests/integration/contract-bindings.test.ts 逐条钉住。
export const [
  PENDING_ASSIGNMENT,
  IN_REVIEW_AWAITING_REVIEWER,
  IN_REVIEW_AWAITING_AUTHOR,
  APPROVED_PENDING_MERGE,
  APPROVED_CONFLICTED,
  APPROVED_SELF,
  MERGED,
  CLOSED,
] = MR_STATUS;

export const ALL_STATUSES: readonly MrStatus[] = MR_STATUS;

// 01 §6 不变量 3：merged / closed 无出边，所有「未结」查询都以这个集合取补。
export const TERMINAL_STATUSES: readonly MrStatus[] = [MERGED, CLOSED];

export const NON_TERMINAL_STATUSES: readonly MrStatus[] = MR_STATUS.filter(
  (status) => status !== MERGED && status !== CLOSED,
);

export const [OWNER_CLOSED, AUTHOR_WITHDRAWN, SYSTEM_CLOSED] = CLOSE_REASON;

export const ALL_CLOSE_REASONS: readonly CloseReasonValue[] = CLOSE_REASON;

export const [OWNER_ROLE, AUTHOR_ROLE, REVIEWER_ROLE, READER_ROLE] = PROJECT_ROLE;

export const [
  NOT_FOUND,
  FORBIDDEN,
  MISSING_REVISION,
  MAIN_ADVANCED,
  CONFLICT_DETECTED,
  SELF_REVIEW_NO_LONGER_VALID,
  ASSIGNEE_INVALID,
  INVITE_ROLE_INVALID,
  PAGE_SIZE_EXCEEDED,
  INVALID_CURSOR,
  INVITE_INVALID,
  PROJECT_ARCHIVED,
  INVALID_TRANSITION,
  TRANSFER_TARGET_INVALID,
  ACTIVE_MR_EXISTS,
  COLLABORATOR_INVALID,
] = ERROR_CODE;

export const ALL_ERROR_CODES: readonly ErrorCode[] = ERROR_CODE;

export type { CloseReason, ErrorCode, MrStatus };
