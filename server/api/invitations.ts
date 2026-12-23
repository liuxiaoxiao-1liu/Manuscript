/**
 * 邀请创建载荷。
 *
 * 角色取值来自 contracts/enums.ts 的 `PROJECT_ROLE`，只放开 AUTHOR / REVIEWER：
 * 授 OWNER 属 400 `invite_role_invalid`（02 §7、01 §8）。本层只挡形状，
 * 「邀请者是不是主编」由守卫判定。
 */
import { PROJECT_ROLE } from "@contracts/enums";
import { z } from "zod";
import { hasNoControlCharacters } from "./identifiers";
import { MAX_INVITE_EXPIRES_IN_HOURS, MAX_NORMALIZED_VALUE_LENGTH } from "./limits";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

/** 02 §7：邀请角色仅 author / reviewer。 */
export const INVITATION_ROLE = [PROJECT_ROLE[1], PROJECT_ROLE[2]] as const;

export const inviteRoleSchema = z.enum(INVITATION_ROLE);

/** 02 §7：邀请身份类型取值域仅 email（创建入口收紧为非 email 即 400 invalid_request）。 */
export const INVITE_IDENTITY_TYPE_EMAIL = "email";

export const createInvitationBodySchema = z.strictObject({
  role: inviteRoleSchema,
  identity_type: z.literal(INVITE_IDENTITY_TYPE_EMAIL),
  normalized_value: z
    .string()
    .min(1)
    .max(MAX_NORMALIZED_VALUE_LENGTH)
    .refine(hasNoControlCharacters, { message: "身份值不得包含控制字符" }),
  expires_in_hours: z.number().int().min(1).max(MAX_INVITE_EXPIRES_IN_HOURS),
});

export type CreateInvitationBody = z.output<typeof createInvitationBodySchema>;

export function parseCreateInvitationBody(input: unknown): ParseResult<CreateInvitationBody> {
  return parseWith(createInvitationBodySchema, input);
}
