/**
 * 审阅段命令：T3 指派、T4 拒绝指派、T5 请求修改、T6 重新提交。
 *
 * 守卫、副作用与通知全部由领域层决策（02 §3、02 §6），本层只负责事务编排。
 */
import { runMrTransition, assigneeParams } from "./transition-runner";
import type { AssigneeCommandInput, CommandInput, MrCommandDeps, MrCommandResult } from "./types";

export function assignMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: AssigneeCommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T3",
    action: "assign",
    actorId,
    projectId,
    mrId,
    input,
    params: assigneeParams(input),
    deps,
  });
}

export function rejectAssignment(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T4",
    action: "reject-assignment",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

export function requestChanges(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T5",
    action: "request-changes",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

export function resubmitMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T6",
    action: "resubmit",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}
