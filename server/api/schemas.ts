/**
 * 入参契约与校验的聚合出口（07 §6）。
 *
 * 边界：本模块只描述请求载荷形状，不接数据库、不实现业务规则、不写路由。
 * 校验失败只返回 issues，业务错误码与 HTTP 状态由 HTTP 层映射（01 §8）。
 */
export {
  CONTROL_CHARACTER_PATTERN,
  DEFAULT_PAGE_SIZE,
  MAX_BODY_BYTES,
  MAX_IDENTITY_TYPE_LENGTH,
  MAX_INVITE_EXPIRES_IN_HOURS,
  MAX_NORMALIZED_VALUE_LENGTH,
  MAX_OPAQUE_ID_LENGTH,
  MAX_OPAQUE_TOKEN_LENGTH,
} from "./limits";

export { formatIssuePath, parseWith, toValidationIssues } from "./result";
export type { ParseResult, ValidationIssue } from "./result";

export {
  clientRequestIdSchema,
  hasNoControlCharacters,
  opaqueIdSchema,
  opaqueTokenSchema,
} from "./identifiers";

export { listQuerySchema, pageSizeSchema, parseListQuery } from "./pagination";
export type { ListQuery } from "./pagination";

export {
  assignMrBodySchema,
  collaboratorBodySchema,
  createMrBodySchema,
  emptyBodySchema,
  memberRemovalBodySchema,
  mergeMrBodySchema,
  ownershipTransferBodySchema,
  parseAssignMrBody,
  parseCollaboratorBody,
  parseCreateMrBody,
  parseEmptyBody,
  parseMemberRemovalBody,
  parseMergeMrBody,
  parseOwnershipTransferBody,
} from "./mr-actions";
export type {
  AssignMrBody,
  CollaboratorBody,
  CreateMrBody,
  EmptyBody,
  MemberRemovalBody,
  MergeMrBody,
  OwnershipTransferBody,
} from "./mr-actions";

export {
  INVITATION_ROLE,
  createInvitationBodySchema,
  inviteRoleSchema,
  parseCreateInvitationBody,
} from "./invitations";
export type { CreateInvitationBody } from "./invitations";

export {
  MAX_BRANCH_NAME_LENGTH,
  MAX_PROJECT_INTRO_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_SLUG_LENGTH,
  PROJECT_SLUG_PATTERN,
  branchCommitBodySchema,
  branchCommitParagraphSchema,
  createBranchBodySchema,
  createProjectBodySchema,
  parseBranchCommitBody,
  parseCreateBranchBody,
  parseCreateProjectBody,
  parseUpdateProjectBody,
  projectSlugSchema,
  updateProjectBodySchema,
} from "./projects";
export type {
  BranchCommitBody,
  BranchCommitParagraphBody,
  CreateBranchBody,
  CreateProjectBody,
  UpdateProjectBody,
} from "./projects";
