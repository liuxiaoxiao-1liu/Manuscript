/**
 * 测试用业务流助手：只通过命令服务推进到目标状态，减少重复样板。
 */
import type { Database } from "@server/repositories";
import { assignMr, createMr, requestChanges } from "@server/services/commands/mr";
import type {
  MrCommandDeps,
  MrCommandResult,
  MrCommandSuccess,
} from "@server/services/commands/mr";

import type { CommandScenario } from "./harness";
import { makeDeps } from "./harness";

export async function mustOk(run: Promise<MrCommandResult>): Promise<MrCommandSuccess> {
  const result = await run;
  if (!result.ok) {
    throw new Error(`命令失败：${result.code}`);
  }
  return result;
}

export async function createPendingMrFor(
  db: Database,
  scenario: CommandScenario,
  actorId: string,
  branchId: string,
  deps?: MrCommandDeps,
): Promise<string> {
  const result = await mustOk(
    createMr(actorId, scenario.projectId, null, { branchId }, deps ?? makeDeps(db)),
  );
  return result.mrId;
}

export async function createPendingMr(
  db: Database,
  scenario: CommandScenario,
  deps?: MrCommandDeps,
): Promise<string> {
  return createPendingMrFor(db, scenario, scenario.authorId, scenario.branchId, deps);
}

export async function createInReviewMr(
  db: Database,
  scenario: CommandScenario,
  deps?: MrCommandDeps,
): Promise<string> {
  const mrId = await createPendingMr(db, scenario, deps);
  await mustOk(
    assignMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { assigneeCandidateId: scenario.reviewerId },
      deps ?? makeDeps(db),
    ),
  );
  return mrId;
}

export async function createAwaitingAuthorMr(
  db: Database,
  scenario: CommandScenario,
  deps?: MrCommandDeps,
): Promise<string> {
  const mrId = await createInReviewMr(db, scenario, deps);
  await mustOk(
    requestChanges(scenario.reviewerId, scenario.projectId, mrId, {}, deps ?? makeDeps(db)),
  );
  return mrId;
}
