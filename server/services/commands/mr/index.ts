/**
 * MR 命令服务出口（事务编排，不含 HTTP）。
 *
 * 只覆盖本批转移：T1–T6、T12–T16 与协作者增删；T7–T11 / T16a / T17–T21 不在本模块范围。
 */
export { createMr } from "./create";
export { assignMr, rejectAssignment, requestChanges, resubmitMr } from "./transitions-review";
export { closeMr, reassignMr, returnMr, unassignMr, withdrawMr } from "./transitions-owner";
export { addCollaborator, removeCollaborator } from "./collaborators";
export type {
  AssigneeCommandInput,
  CollaboratorCommandInput,
  CommandInput,
  CreateMrInput,
  MrCommandDeps,
  MrCommandFailure,
  MrCommandResult,
  MrCommandSuccess,
  NotificationPublisher,
} from "./types";

export { approveMr, reconcileApproved, resolveConflict } from "./merge-review";
export { mergeMr } from "./merge-command";
export type {
  MergeMrFailure,
  MergeMrInput,
  MergeMrResult,
  MergeMrSuccess,
  ReconciledMrResult,
  ReconcileApprovedResult,
} from "./merge-types";
