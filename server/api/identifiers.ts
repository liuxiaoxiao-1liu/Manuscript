/**
 * 字符串型入参的基础形状：不透明 ID、不透明令牌、控制字符禁令。
 *
 * 只做形状约束，不判断「这个 ID 是否指向有效成员」——那属于转移守卫
 * （01 §10、02 §11），本层无权也无法判断。
 */
import { z } from "zod";
import { CONTROL_CHARACTER_PATTERN, MAX_OPAQUE_ID_LENGTH, MAX_OPAQUE_TOKEN_LENGTH } from "./limits";

export function hasNoControlCharacters(value: string): boolean {
  return !CONTROL_CHARACTER_PATTERN.test(value);
}

/** 01 §7：不透明 ID，长度 1–128，禁止空串与控制字符。 */
export const opaqueIdSchema = z
  .string()
  .min(1)
  .max(MAX_OPAQUE_ID_LENGTH)
  .refine(hasNoControlCharacters, { message: "标识不得包含控制字符" });

/** 游标与 `snapshot_token` 等由服务端签发的令牌，长度 1–512。 */
export const opaqueTokenSchema = z
  .string()
  .min(1)
  .max(MAX_OPAQUE_TOKEN_LENGTH)
  .refine(hasNoControlCharacters, { message: "令牌不得包含控制字符" });

/** 02 §5：合并幂等键由客户端生成，只约束形状，唯一性由 `(mr_id, client_request_id)` 索引兜底。 */
export const clientRequestIdSchema = z
  .string()
  .min(1)
  .max(MAX_OPAQUE_ID_LENGTH)
  .refine(hasNoControlCharacters, { message: "幂等键不得包含控制字符" });
