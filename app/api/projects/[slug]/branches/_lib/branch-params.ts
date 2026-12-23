/**
 * 分支路由的路径参数形状校验（01 §8：参数形状非法归 invalid_request）。
 *
 * 只挡形状不对的输入，分支是否存在与是否可见交给服务层裁决（01 §5、02 §10）。
 */
import { opaqueIdSchema } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

function invalidRequest(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason } });
}

/** 01 §7：分支 ID 是不透明 ID，非空、长度上限 128、禁控制字符。 */
export function parseBranchIdParam(raw: string | undefined): string {
  const parsed = opaqueIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalidRequest("branch-id");
  }
  return parsed.data;
}
