/**
 * MR 写路由的 HTTP 边界装配（01 §7、01 §8、02 §14.3–§14.4、07 §3、§6、§7）。
 *
 * 只做路径/载荷解析、会话与 CSRF 入口、响应投影和错误信封映射；
 * 转移守卫、事务与通知由 server/services/commands/mr 判定，不在路由层复述（07 §3）。
 */
import type { CloseReason, ErrorCode, MrStatus } from "@contracts/enums";
import { Status } from "@server/domain";
import {
  opaqueIdSchema,
  parseAssignMrBody,
  parseCollaboratorBody,
  parseCreateMrBody,
  parseEmptyBody,
  parseMergeMrBody,
} from "@server/api";
import type { AssignMrBody, CollaboratorBody, CreateMrBody, MergeMrBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type {
  MergeMrResult,
  MergeMrSuccess,
  MrCommandResult,
  MrCommandSuccess,
} from "@server/services/commands/mr";

import { readJsonBody } from "../../../../_lib/json-body";
import { assertNoQuery, parseMrIdParam, parseSlugParam } from "../../../_lib/read-params";
import {
  readOptionalJsonBody,
  requireWriteActor,
} from "../../../../invitations/_lib/write-context";

const APPROVED_SELF_STATUS = Status.ApprovedSelf;

function invalidRequest(cause?: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, cause === undefined ? {} : { cause });
}

export interface ProjectWriteContext {
  readonly actorId: string;
  readonly slug: string;
}

export interface MrWriteContext extends ProjectWriteContext {
  readonly mrId: string;
}

/** 项目级写入口：slug 形状 → 无查询参数 → 会话与 CSRF。 */
export async function beginProjectWrite(
  request: Request,
  params: { readonly slug: string },
): Promise<ProjectWriteContext> {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  return { actorId: actor.userId, slug };
}

/** MR 级写入口：slug 与 mrId 形状 → 无查询参数 → 会话与 CSRF。 */
export async function beginMrWrite(
  request: Request,
  params: { readonly slug: string; readonly mrId: string },
): Promise<MrWriteContext> {
  const slug = parseSlugParam(params.slug);
  const mrId = parseMrIdParam(params.mrId);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  return { actorId: actor.userId, slug, mrId };
}

export function parseUserIdParam(raw: string | undefined): string {
  const parsed = opaqueIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalidRequest(parsed.error);
  }
  return parsed.data;
}

export async function readCreateMrBody(request: Request): Promise<CreateMrBody> {
  const parsed = parseCreateMrBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  return parsed.data;
}

export async function readAssignMrBody(request: Request): Promise<AssignMrBody> {
  const parsed = parseAssignMrBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  return parsed.data;
}

export async function readCollaboratorBody(request: Request): Promise<CollaboratorBody> {
  const parsed = parseCollaboratorBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  return parsed.data;
}

/** 无 body 的 POST：缺省或空对象接受，null 与未知字段按 invalid_request 拒绝。 */
export async function readEmptyActionBody(request: Request): Promise<void> {
  const parsed = parseEmptyBody(await readOptionalJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
}

/**
 * 合并载荷：先判「是否带了 expected_main_revision_token」映射 missing_revision（01 §8），
 * 再按严格对象校验其余字段与未知字段（07 §6）。
 */
export async function readMergeMrBody(request: Request): Promise<MergeMrBody> {
  const raw = await readOptionalJsonBody(request);
  if (raw === undefined) {
    throw new HttpBoundaryError(ERROR_CODES.missing_revision);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw invalidRequest({ reason: "merge-body-not-object" });
  }
  const token = (raw as Record<string, unknown>)["expected_main_revision_token"];
  if (token === undefined || token === null) {
    throw new HttpBoundaryError(ERROR_CODES.missing_revision);
  }
  const parsed = parseMergeMrBody(raw);
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  return parsed.data;
}

/** DELETE 移除协作者允许缺省 body；携带时必须是匹配路径 userId 的严格对象。 */
export async function assertOptionalCollaboratorBody(
  request: Request,
  userId: string,
): Promise<void> {
  const raw = await readOptionalJsonBody(request);
  if (raw === undefined) {
    return;
  }
  const parsed = parseCollaboratorBody(raw);
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  if (parsed.data.user_id !== userId) {
    throw invalidRequest({ reason: "user_id-mismatch" });
  }
}

interface CommandFailureOptions {
  currentMainRevisionToken?: string;
  status?: MrStatus;
}

/**
 * 01 §7：`status` 只允许随 `invalid_transition` 出现，`current_main_revision_token` 只允许随 `main_advanced` 出现。
 * 命令层已按码过滤字段，这里再按契约兜底一次，避免把不该出现的键写进信封。
 */
function commandFailure(code: ErrorCode, options: CommandFailureOptions = {}): HttpBoundaryError {
  const errorOptions: { status?: MrStatus; currentMainRevisionToken?: string } = {};
  if (code === ERROR_CODES.invalid_transition && options.status !== undefined) {
    errorOptions.status = options.status;
  }
  if (options.currentMainRevisionToken !== undefined) {
    errorOptions.currentMainRevisionToken = options.currentMainRevisionToken;
  }
  return new HttpBoundaryError(code, errorOptions);
}

export function unwrapMrCommand(result: MrCommandResult): MrCommandSuccess {
  if (!result.ok) {
    throw commandFailure(result.code, result.status === undefined ? {} : { status: result.status });
  }
  return result;
}

export function unwrapMergeResult(result: MergeMrResult): MergeMrSuccess {
  if (!result.ok) {
    const options: CommandFailureOptions = {};
    if (result.status !== undefined) {
      options.status = result.status;
    }
    if (result.current_main_revision_token !== undefined) {
      options.currentMainRevisionToken = result.current_main_revision_token;
    }
    throw commandFailure(result.code, options);
  }
  return result;
}

export interface MrActionView {
  readonly project_id: string;
  readonly mr_id: string;
  readonly status: MrStatus;
  readonly round_number: number;
  readonly assignee_id: string | null;
  readonly close_reason: CloseReason;
  /** 01 §4：派生字段，不落库。 */
  readonly self_review: boolean;
  readonly was_self_review: boolean;
  readonly collaborator_ids: readonly string[];
}

export function actionViewOf(result: MrCommandSuccess): MrActionView {
  return {
    project_id: result.projectId,
    mr_id: result.mrId,
    status: result.status,
    round_number: result.roundNumber,
    assignee_id: result.assigneeId,
    close_reason: result.closeReason,
    self_review: result.status === APPROVED_SELF_STATUS,
    was_self_review: result.wasSelfReview,
    collaborator_ids: [...result.collaboratorIds],
  };
}

/** 01 §7：合并成功键集与 `merge_snapshot` 的子键都按对外 snake_case 投影。 */
export function mergeViewOf(result: MergeMrSuccess): {
  readonly status: MrStatus;
  readonly version_no: number;
  readonly main_revision_token: string;
  readonly merge_snapshot: {
    readonly version_no: number;
    readonly main_revision_seq: number;
    readonly main_revision_token: string;
    readonly merged_at: string;
    readonly paragraph_ids: readonly string[];
  };
} {
  const snapshot = result.merge_snapshot;
  return {
    status: result.status,
    version_no: result.version_no,
    main_revision_token: result.main_revision_token,
    merge_snapshot: {
      version_no: snapshot.versionNo,
      main_revision_seq: snapshot.mainRevisionSeq,
      main_revision_token: snapshot.mainRevisionToken,
      merged_at: snapshot.mergedAt,
      paragraph_ids: [...snapshot.paragraphIds],
    },
  };
}
