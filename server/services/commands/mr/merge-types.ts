/**
 * 合并链路的命令输入 / 输出契约（02 §5、01 §7）。
 *
 * 成功响应字段名按 01 §7 的对外契约（snake_case）；错误只带业务码，
 * `main_advanced` 额外携带远端当前主干 token（01 §8）。
 */
import type { ErrorCode, MrStatus } from "@contracts/enums";
import type { MergeSnapshot } from "@server/domain";

import type { CommandInput } from "./types";

export interface MergeMrInput extends CommandInput {
  /** 01 §8：缺失返回 400 `missing_revision`。 */
  readonly expectedMainRevisionToken?: string | null;
  /** 02 §5：幂等键 `(mr_id, client_request_id)` 的客户端部分。 */
  readonly clientRequestId?: string;
}

export interface MergeMrSuccess {
  readonly ok: true;
  readonly projectId: string;
  readonly mrId: string;
  readonly status: MrStatus;
  readonly version_no: number;
  readonly main_revision_token: string;
  readonly merge_snapshot: MergeSnapshot;
}

export interface MergeMrFailure {
  readonly ok: false;
  readonly code: ErrorCode;
  /** 仅 `main_advanced` 携带（01 §7 错误信封）。 */
  readonly current_main_revision_token?: string;
  /** 仅 `invalid_transition` 携带，值为当前 MR 状态（01 §7）。 */
  readonly status?: MrStatus;
}

export type MergeMrResult = MergeMrSuccess | MergeMrFailure;

export interface ReconciledMrResult {
  readonly mrId: string;
  readonly status: MrStatus;
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
  readonly conflict: boolean;
}

export type ReconcileApprovedResult =
  | { readonly ok: true; readonly results: readonly ReconciledMrResult[] }
  | { readonly ok: false; readonly code: ErrorCode };
