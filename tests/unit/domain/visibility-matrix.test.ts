import { describe, expect, it } from "vitest";

import { ErrorCodes, RESOURCE_KINDS, actorOf, decideResourceAccess } from "@server/domain";
import type {
  AccessRequest,
  Actor,
  FieldProjection,
  IdentityKind,
  ResourceKind,
} from "@server/domain";

import { makeBranch, makeInReviewMr, makeProject } from "../../factories";

type Expectation = FieldProjection | "hidden";

const project = makeProject();
const mr = makeInReviewMr({ project });
const branch = makeBranch({ ownerId: "u-author", projectId: project.projectId });
const relatedMrs = [mr];

const baseRequest = (actor: Actor, resource: ResourceKind): AccessRequest => ({
  project,
  actor,
  resource,
  mr,
  branch,
  relatedMrs,
});

const IDENTITIES: readonly { readonly kind: IdentityKind; readonly actor: Actor }[] = [
  { kind: "owner", actor: actorOf("u-owner") },
  { kind: "author", actor: actorOf("u-author") },
  { kind: "reviewer", actor: actorOf("u-reviewer") },
  { kind: "anonymous", actor: actorOf(null) },
  { kind: "non_member", actor: actorOf("u-outsider") },
];

/** 01 §5 十九条资源矩阵的人工对照表（测试 oracle，不引用实现）。 */
const MATRIX_EXPECTATION: readonly (Record<IdentityKind, Expectation> & {
  readonly resource: ResourceKind;
})[] = [
  {
    resource: "project_basic_info",
    owner: "whitelist",
    author: "whitelist",
    reviewer: "whitelist",
    anonymous: "whitelist",
    non_member: "whitelist",
  },
  {
    resource: "public_main",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "full",
    non_member: "full",
  },
  {
    resource: "main_paragraph_snapshot",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "main_version_history",
    owner: "full",
    author: "whitelist",
    reviewer: "whitelist",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "branch_list",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "branch_content",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "commit_history",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "mr_list",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "mr_detail",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "inline_comment",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "mr_level_comment",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "thread_status",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "review_round",
    owner: "full",
    author: "full",
    reviewer: "full",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "conflict_panel",
    owner: "full",
    author: "restricted",
    reviewer: "hidden",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "member_list",
    owner: "full",
    author: "hidden",
    reviewer: "hidden",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "project_role_assignment",
    owner: "full",
    author: "restricted",
    reviewer: "restricted",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "pending_invitation_sent",
    owner: "full",
    author: "hidden",
    reviewer: "hidden",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "invitation_token",
    owner: "full",
    author: "hidden",
    reviewer: "hidden",
    anonymous: "hidden",
    non_member: "hidden",
  },
  {
    resource: "project_search",
    owner: "full",
    author: "restricted",
    reviewer: "restricted",
    anonymous: "whitelist",
    non_member: "whitelist",
  },
];

describe("01 §5 可见性矩阵（19 资源 × 5 身份）", () => {
  it("对照表覆盖全部资源类型", () => {
    expect(MATRIX_EXPECTATION.map((row) => row.resource).sort()).toEqual(
      [...RESOURCE_KINDS].sort(),
    );
  });

  for (const row of MATRIX_EXPECTATION) {
    for (const identity of IDENTITIES) {
      const expected = row[identity.kind];
      it(`${row.resource} × ${identity.kind} → ${expected}`, () => {
        const decision = decideResourceAccess(baseRequest(identity.actor, row.resource));
        if (expected === "hidden") {
          expect(decision.visible).toBe(false);
          expect(decision.visible ? null : decision.code).toBe(ErrorCodes.NotFound);
          return;
        }
        expect(decision.visible).toBe(true);
        expect(decision.visible ? decision.projection : null).toBe(expected);
      });
    }
  }

  it("无权访问不返回 forbidden，避免用 403 暗示资源存在", () => {
    const decision = decideResourceAccess(baseRequest(actorOf("u-outsider"), "mr_detail"));
    expect(decision).toEqual({ visible: false, code: ErrorCodes.NotFound });
  });
});
