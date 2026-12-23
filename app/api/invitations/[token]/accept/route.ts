import { opaqueTokenSchema } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { acceptInvitation } from "@server/services/commands/membership";

import { resolveOpId, requireWriteActor } from "../../_lib/write-context";
import { createParamApiRoute } from "../../../projects/_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface AcceptInvitationParams {
  readonly token: string;
}

export const POST = createParamApiRoute<AcceptInvitationParams>(async (request, params) => {
  const actor = await requireWriteActor(request);
  const parsed = opaqueTokenSchema.safeParse(params.token);
  if (!parsed.success) {
    throw new HttpBoundaryError(ERROR_CODES.invite_invalid, { cause: parsed.error });
  }
  const result = await acceptInvitation(actor.userId, {
    token: parsed.data,
    opId: resolveOpId(request, "accept-invitation"),
  });
  // 最小结果：不返回邀请令牌，兑换结果仅供前端刷新会话数据（02 §7、03 §4）。
  return {
    status: 200,
    body: {
      project_id: result.projectId,
      role: result.role,
      was_already_member: result.wasAlreadyMember,
      role_added: result.roleAdded,
      permission_version: result.permissionVersion,
    },
  };
});
