import { PROJECT_ROLE } from "@contracts/enums";
import { parseCreateInvitationBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { listSentInvitations } from "@server/services";
import { createInvitation } from "@server/services/commands/membership";

import { readJsonBody } from "../../../_lib/json-body";
import { assertNoQuery, parseListQuery, parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { resolveRequestActor } from "../../_lib/read-session";
import { createParamApiRoute } from "../../_lib/route-with-params";
import { resolveOpId, requireWriteActor } from "../../../invitations/_lib/write-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

function isOwnerRolePayload(input: unknown, issues: readonly { readonly path: string }[]): boolean {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return false;
  }
  const role = (input as Record<string, unknown>)["role"];
  if (role !== PROJECT_ROLE[0]) {
    return false;
  }
  // 仅当角色是唯一非法字段时映射为 invite_role_invalid，其余形状问题仍归 invalid_request（01 §8）。
  return issues.length > 0 && issues.every((issue) => issue.path === "role");
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const query = parseListQuery(request);
  const actorId = await resolveRequestActor(request);
  if (actorId === null) {
    // 项目内只读资源：未登录按不可见处理，与「已登录但不可见」同形（01-common §8）。
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const projectId = await requireProjectIdBySlug(slug);
  const result = await listSentInvitations(actorId, projectId, query);
  return { status: 200, body: result };
});

export const POST = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const rawBody = await readJsonBody(request);
  const parsed = parseCreateInvitationBody(rawBody);
  if (!parsed.ok) {
    if (isOwnerRolePayload(rawBody, parsed.issues)) {
      throw new HttpBoundaryError(ERROR_CODES.invite_role_invalid, {
        cause: { issues: parsed.issues },
      });
    }
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
      cause: { issues: parsed.issues },
    });
  }
  const repositoryOpId = resolveOpId(request, "create-invitation");
  const projectId = await requireProjectIdBySlug(slug);
  const result = await createInvitation(actor.userId, {
    projectId,
    role: parsed.data.role,
    identityType: parsed.data.identity_type,
    normalizedValue: parsed.data.normalized_value,
    expiresInHours: parsed.data.expires_in_hours,
    opId: repositoryOpId,
  });
  return {
    status: 200,
    body: {
      invitation_id: result.invitationId,
      token: result.token,
      project_id: result.projectId,
      role: result.role,
      identity_type: result.identityType,
      normalized_value: result.normalizedValue,
      expires_at: result.expiresAt,
    },
  };
});
