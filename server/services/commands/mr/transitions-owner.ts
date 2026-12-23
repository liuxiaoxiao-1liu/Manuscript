/**
 * 裁决区与撤回命令：T12 关闭、T13 撤回、T14 撤销指派、T15 改派、T16 退回。
 *
 * 守卫、副作用与通知全部由领域层决策（02 §3、02 §6），本层只负责事务编排。
 */
import { runMrTransition, assigneeParams } from "./transition-runner";
import type { AssigneeCommandInput, CommandInput, MrCommandDeps, MrCommandResult } from "./types";

export function closeMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T12",
    action: "close",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

export function withdrawMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T13",
    action: "withdraw",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

export function unassignMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T14",
    action: "unassign",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

export function reassignMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: AssigneeCommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T15",
    action: "reassign",
    actorId,
    projectId,
    mrId,
    input,
    params: assigneeParams(input),
    deps,
  });
}

export function returnMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T16",
    action: "return",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}
