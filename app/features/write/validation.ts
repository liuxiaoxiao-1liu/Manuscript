// 写入口表单的客户端提交前校验。规则与服务端 schema 对齐（server/api/projects.ts、
// server/api/invitations.ts；文档口径见 02-backend §3.1、§7），服务端仍是唯一裁决者（03-frontend §1）。

import { INVITE_ROLE, type InviteRole } from "@contracts/enums";

export const MAX_PROJECT_SLUG_LENGTH = 64;
export const MAX_PROJECT_NAME_LENGTH = 128;
export const MAX_PROJECT_INTRO_LENGTH = 512;
export const MAX_BRANCH_NAME_LENGTH = 128;
export const MAX_INVITATION_VALUE_LENGTH = 320;
export const MAX_INVITATION_EXPIRES_HOURS = 720;

/** 02 §3.1：slug 长度 1–64，仅小写字母、数字与连字符，不得以连字符开头或结尾。 */
export const PROJECT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

export interface CreateProjectFormInput {
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
}

export interface CreateProjectFieldErrors {
  slug?: string;
  name?: string;
  intro?: string;
}

export const validateCreateProject = (input: CreateProjectFormInput): CreateProjectFieldErrors => {
  const errors: CreateProjectFieldErrors = {};
  const slug = input.slug.trim();
  if (slug.length === 0) {
    errors.slug = "请填写项目标识";
  } else if (slug.length > MAX_PROJECT_SLUG_LENGTH) {
    errors.slug = `项目标识不能超过 ${MAX_PROJECT_SLUG_LENGTH} 个字符`;
  } else if (!PROJECT_SLUG_PATTERN.test(slug)) {
    errors.slug = "项目标识仅允许小写字母、数字与连字符，且不能以连字符开头或结尾";
  }

  if (input.name.trim().length === 0) {
    errors.name = "请填写项目名称";
  } else if (input.name.length > MAX_PROJECT_NAME_LENGTH) {
    errors.name = `项目名称不能超过 ${MAX_PROJECT_NAME_LENGTH} 个字符`;
  }

  if (input.intro.length > MAX_PROJECT_INTRO_LENGTH) {
    errors.intro = `项目简介不能超过 ${MAX_PROJECT_INTRO_LENGTH} 个字符`;
  }
  return errors;
};

export const hasCreateProjectErrors = (errors: CreateProjectFieldErrors): boolean =>
  errors.slug !== undefined || errors.name !== undefined || errors.intro !== undefined;

export interface CreateBranchFormInput {
  readonly name: string;
}

export interface CreateBranchFieldErrors {
  name?: string;
}

export const validateCreateBranch = (input: CreateBranchFormInput): CreateBranchFieldErrors => {
  const name = input.name.trim();
  if (name.length === 0) {
    return { name: "请填写分支名称" };
  }
  if (name.length > MAX_BRANCH_NAME_LENGTH) {
    return { name: `分支名称不能超过 ${MAX_BRANCH_NAME_LENGTH} 个字符` };
  }
  if (CONTROL_CHARACTER_PATTERN.test(name)) {
    return { name: "分支名称不得包含控制字符" };
  }
  return {};
};

export const hasCreateBranchErrors = (errors: CreateBranchFieldErrors): boolean =>
  errors.name !== undefined;

export interface InvitationFormInput {
  readonly role: InviteRole;
  readonly inviteeEmail: string;
  readonly expiresInHours: string;
}

export interface InvitationFieldErrors {
  inviteeEmail?: string;
  expiresInHours?: string;
}

export const isInviteRole = (value: string): value is InviteRole =>
  (INVITE_ROLE as readonly string[]).includes(value);

export const validateInvitation = (input: InvitationFormInput): InvitationFieldErrors => {
  const errors: InvitationFieldErrors = {};
  const email = input.inviteeEmail.trim();
  if (email.length === 0) {
    errors.inviteeEmail = "请填写被邀请人的登录邮箱";
  } else if (email.length > MAX_INVITATION_VALUE_LENGTH) {
    errors.inviteeEmail = `邮箱不能超过 ${MAX_INVITATION_VALUE_LENGTH} 个字符`;
  } else if (CONTROL_CHARACTER_PATTERN.test(email)) {
    errors.inviteeEmail = "邮箱不得包含控制字符";
  }

  const rawHours = input.expiresInHours.trim();
  const hours = Number(rawHours);
  if (rawHours.length === 0 || !Number.isInteger(hours)) {
    errors.expiresInHours = "有效期需为整数小时";
  } else if (hours < 1 || hours > MAX_INVITATION_EXPIRES_HOURS) {
    errors.expiresInHours = `有效期需在 1–${MAX_INVITATION_EXPIRES_HOURS} 小时之间`;
  }
  return errors;
};

export const hasInvitationErrors = (errors: InvitationFieldErrors): boolean =>
  errors.inviteeEmail !== undefined || errors.expiresInHours !== undefined;

/** 表单传入的字符串角色转为受约束的邀请角色；非法值返回 null，不猜默认值。 */
export const parseInviteRole = (value: string): InviteRole | null =>
  isInviteRole(value) ? value : null;

export interface UpdateProjectFormInput {
  readonly name: string;
  readonly intro: string;
}

export interface UpdateProjectFieldErrors {
  name?: string;
  intro?: string;
}

/** 02 §3.1：项目设置与创建项目共用名称 / 简介长度规则，slug 不可改。 */
export const validateUpdateProject = (input: UpdateProjectFormInput): UpdateProjectFieldErrors => {
  const errors: UpdateProjectFieldErrors = {};
  if (input.name.trim().length === 0) {
    errors.name = "请填写项目名称";
  } else if (input.name.length > MAX_PROJECT_NAME_LENGTH) {
    errors.name = `项目名称不能超过 ${MAX_PROJECT_NAME_LENGTH} 个字符`;
  }
  if (input.intro.length > MAX_PROJECT_INTRO_LENGTH) {
    errors.intro = `项目简介不能超过 ${MAX_PROJECT_INTRO_LENGTH} 个字符`;
  }
  return errors;
};

export const hasUpdateProjectErrors = (errors: UpdateProjectFieldErrors): boolean =>
  errors.name !== undefined || errors.intro !== undefined;

/** 03 §5.4：新建合并请求前必须选择来源分支。 */
export const validateCreateMrBranch = (branchId: string): string | undefined =>
  branchId.trim().length === 0 ? "请选择来源分支" : undefined;
