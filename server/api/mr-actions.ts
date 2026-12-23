/**
 * MR 相关动作的请求载荷形状。
 *
 * 只表达「字段在不在、类型对不对」；状态是否允许该动作、请求者是否有权，
 * 由转移守卫判定（01 §10、02 §3），不在本层出现。
 */
import { z } from "zod";
import { clientRequestIdSchema, opaqueIdSchema, opaqueTokenSchema } from "./identifiers";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

/** T1 / T2：创建 MR 只需要分支标识。 */
export const createMrBodySchema = z.strictObject({
  branch_id: opaqueIdSchema,
});

export type CreateMrBody = z.output<typeof createMrBodySchema>;

export function parseCreateMrBody(input: unknown): ParseResult<CreateMrBody> {
  return parseWith(createMrBodySchema, input);
}

/** T3 / T15：指派与改派只更换审稿人。 */
export const assignMrBodySchema = z.strictObject({
  assignee_id: opaqueIdSchema,
});

export type AssignMrBody = z.output<typeof assignMrBodySchema>;

export function parseAssignMrBody(input: unknown): ParseResult<AssignMrBody> {
  return parseWith(assignMrBodySchema, input);
}

/**
 * T10 / T11：`expected_main_revision_token` 缺省时由 HTTP 层映射为 400 `missing_revision`（01 §8）；
 * `client_request_id` 支撑 `(mr_id, client_request_id)` 幂等（02 §5）。
 */
export const mergeMrBodySchema = z.strictObject({
  expected_main_revision_token: opaqueTokenSchema,
  client_request_id: clientRequestIdSchema,
});

export type MergeMrBody = z.output<typeof mergeMrBodySchema>;

export function parseMergeMrBody(input: unknown): ParseResult<MergeMrBody> {
  return parseWith(mergeMrBodySchema, input);
}

/** 协作者增删：只带被增删的用户标识，资格与上限由守卫判定（01 §8 `collaborator_invalid`）。 */
export const collaboratorBodySchema = z.strictObject({
  user_id: opaqueIdSchema,
});

export type CollaboratorBody = z.output<typeof collaboratorBodySchema>;

export function parseCollaboratorBody(input: unknown): ParseResult<CollaboratorBody> {
  return parseWith(collaboratorBodySchema, input);
}

/** 成员移出：与协作者增删同形，但语义不同，单独命名以便调用方不会混用。 */
export const memberRemovalBodySchema = z.strictObject({
  user_id: opaqueIdSchema,
});

export type MemberRemovalBody = z.output<typeof memberRemovalBodySchema>;

export function parseMemberRemovalBody(input: unknown): ParseResult<MemberRemovalBody> {
  return parseWith(memberRemovalBodySchema, input);
}

/** T20：所有权交接。目标是否为有效成员、是否自交接由守卫判定（01 §8 `transfer_target_invalid`）。 */
export const ownershipTransferBodySchema = z.strictObject({
  target_user_id: opaqueIdSchema,
});

export type OwnershipTransferBody = z.output<typeof ownershipTransferBodySchema>;

export function parseOwnershipTransferBody(input: unknown): ParseResult<OwnershipTransferBody> {
  return parseWith(ownershipTransferBodySchema, input);
}

/**
 * 无 body 的动作：拒绝指派、请求修改、通过、重新提交、撤回、关闭、退回。
 *
 * 空对象仍是严格对象：客户端多带字段一律拒绝，防止出现「body 里藏着状态」这类越界输入。
 */
export const emptyBodySchema = z.strictObject({});

export type EmptyBody = z.output<typeof emptyBodySchema>;

/** 缺少 body 视同空对象；`null` 不等于「没有 body」，按非法拒绝。 */
export function parseEmptyBody(input: unknown): ParseResult<EmptyBody> {
  return parseWith(emptyBodySchema, input === undefined ? {} : input);
}
