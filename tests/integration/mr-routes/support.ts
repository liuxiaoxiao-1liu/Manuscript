/**
 * MR 写路由集成测试共享装配入口（运行时见 support-runtime，夹具见 support-fixtures）。
 */
export { like, or } from "drizzle-orm";
export {
  TEST_NOW,
  acquireContentSerializationLock,
  authFor,
  createMrRoutePrefix,
  installRouteRuntime,
  paramsOf,
  seedScenario,
  writeRequest,
} from "./support-runtime";
export type {
  AuthHeaders,
  MrScenario,
  SeedScenarioOptions,
  WriteRequestOptions,
} from "./support-runtime";
export {
  ACTION_KEYS,
  MERGE_KEYS,
  ROLE_OWNER,
  STATUS_APPROVED_CONFLICTED,
  STATUS_APPROVED_PENDING_MERGE,
  STATUS_APPROVED_SELF,
  STATUS_AWAITING_AUTHOR,
  STATUS_CLOSED,
  STATUS_IN_REVIEW,
  STATUS_MERGED,
  STATUS_PENDING,
  activeEntry,
  allocateParagraphs,
  cleanupMrRoutePrefix,
  collaboratorIds,
  expectActionBody,
  expectRouteError,
  expectSuccessHeaders,
  mainRevisionRows,
  mrRow,
  projectPointer,
  readJsonRecord,
  roundRows,
  seedBranchCommit,
  seedMainRevision,
  seedMr,
  seedRound,
  snapshotOf,
  sortedKeys,
  tombstoneEntry,
} from "./support-fixtures";
export type {
  ErrorEnvelopeOptions,
  SeedBranchCommitInput,
  SeedMainRevisionInput,
  SeedMrInput,
} from "./support-fixtures";
