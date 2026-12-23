// 写入口的请求构造纯函数。路径与 body 键集以后端路由为准
// （app/api/projects/**，口径见 02-backend §3.1、§7、§8、§11.1）。
// 本文件只构造方法与路径/body，不发送请求、不读取会话、不推断权限（03-frontend §1）。

import type { InviteRole } from "@contracts/enums";

export interface WriteRequestSpec {
  readonly method: "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

/** 项目级接口前缀；slug、分支 ID 与其他不透明标识一律 URL 编码（01-common §7）。 */
export const projectApiBase = (slug: string): string => `/api/projects/${encodeURIComponent(slug)}`;

export const projectPath = (slug: string): string => `/projects/${encodeURIComponent(slug)}`;

export const branchPath = (slug: string, branchId: string): string =>
  `${projectPath(slug)}/branches/${encodeURIComponent(branchId)}`;

export interface CreateProjectInput {
  readonly slug: string;
  readonly name: string;
  readonly intro?: string | null | undefined;
}

/** 创建项目：POST /api/projects { slug, name, intro? }（02 §3.1、03 §5.1）。 */
export const createProjectRequest = (input: CreateProjectInput): WriteRequestSpec => {
  const body: Record<string, unknown> = { slug: input.slug, name: input.name };
  if (typeof input.intro === "string" && input.intro.length > 0) {
    body.intro = input.intro;
  }
  return { method: "POST", path: "/api/projects", body };
};

export interface CreateBranchInput {
  readonly slug: string;
  readonly name: string;
}

/** 创建分支：POST /api/projects/[slug]/branches { name }（02 §3.1、03 §5.1）。 */
export const createBranchRequest = (input: CreateBranchInput): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/branches`,
  body: { name: input.name },
});

export interface CommitParagraph {
  readonly paragraph_id: string | null;
  readonly content: string;
}

export interface CommitBranchInput {
  readonly slug: string;
  readonly branchId: string;
  readonly paragraphs: readonly CommitParagraph[];
}

/**
 * 提交内容：POST /api/projects/[slug]/branches/[branchId]/commits
 * body { paragraphs: [{ paragraph_id, content }] }；数组顺序即 position（02 §3.1、03 §5.1）。
 */
export const commitBranchRequest = (input: CommitBranchInput): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/branches/${encodeURIComponent(input.branchId)}/commits`,
  body: {
    paragraphs: input.paragraphs.map((paragraph) => ({
      paragraph_id: paragraph.paragraph_id,
      content: paragraph.content,
    })),
  },
});

/** 移除成员：DELETE /api/projects/[slug]/members/[userId]，无 body（02 §8）。 */
export const removeMemberRequest = (input: {
  readonly slug: string;
  readonly userId: string;
}): WriteRequestSpec => ({
  method: "DELETE",
  path: `${projectApiBase(input.slug)}/members/${encodeURIComponent(input.userId)}`,
  body: null,
});

/** 所有权交接：POST /api/projects/[slug]/ownership-transfer { target_user_id }（02 §3、02 §11）。 */
export const transferOwnershipRequest = (input: {
  readonly slug: string;
  readonly targetUserId: string;
}): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/ownership-transfer`,
  body: { target_user_id: input.targetUserId },
});

export interface CreateInvitationInput {
  readonly slug: string;
  readonly role: InviteRole;
  readonly identityType: string;
  readonly normalizedValue: string;
  readonly expiresInHours: number;
}

/** 创建邀请：POST /api/projects/[slug]/invitations（02 §7、server/api/invitations.ts）。 */
export const createInvitationRequest = (input: CreateInvitationInput): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/invitations`,
  body: {
    role: input.role,
    identity_type: input.identityType,
    normalized_value: input.normalizedValue,
    expires_in_hours: input.expiresInHours,
  },
});

/** 撤销邀请：DELETE /api/projects/[slug]/invitations/[invitationId]，无 body（02 §7）。 */
export const revokeInvitationRequest = (input: {
  readonly slug: string;
  readonly invitationId: string;
}): WriteRequestSpec => ({
  method: "DELETE",
  path: `${projectApiBase(input.slug)}/invitations/${encodeURIComponent(input.invitationId)}`,
  body: null,
});

/** 退出项目：POST /api/projects/[slug]/leave，无 body（02 §8、02 §11）。 */
export const leaveProjectRequest = (input: { readonly slug: string }): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/leave`,
  body: null,
});

export interface UpdateProjectInput {
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
}

/** 更新项目设置：PATCH /api/projects/[slug] { name, intro }（02 §3.1）。 */
export const updateProjectRequest = (input: UpdateProjectInput): WriteRequestSpec => ({
  method: "PATCH",
  path: projectApiBase(input.slug),
  body: { name: input.name, intro: input.intro },
});

export interface CreateMrInput {
  readonly slug: string;
  readonly branchId: string;
}

/** 新建合并请求：POST /api/projects/[slug]/merge-requests { branch_id }（T1 / T2）。 */
export const createMrRequest = (input: CreateMrInput): WriteRequestSpec => ({
  method: "POST",
  path: `${projectApiBase(input.slug)}/merge-requests`,
  body: { branch_id: input.branchId },
});
