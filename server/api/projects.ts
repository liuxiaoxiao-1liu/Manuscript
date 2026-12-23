/**
 * 项目创建、分支创建与分支提交的请求载荷形状（02 §3.1）。
 *
 * 只校验字段在不在、类型与长度对不对；成员资格、角色、分支归属与基线段落
 * 是否存在由命令层守卫判定（01 §8、01 §10），不在本层重复业务规则。
 */
import { z } from "zod";
import { hasNoControlCharacters, opaqueIdSchema } from "./identifiers";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

/** 02 §3.1：长度 1–64，仅小写字母、数字与连字符，不得以连字符开头或结尾。 */
export const PROJECT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const MAX_PROJECT_SLUG_LENGTH = 64;
export const MAX_PROJECT_NAME_LENGTH = 128;
export const MAX_PROJECT_INTRO_LENGTH = 512;
export const MAX_BRANCH_NAME_LENGTH = 128;

export const projectSlugSchema = z
  .string()
  .min(1)
  .max(MAX_PROJECT_SLUG_LENGTH)
  .regex(PROJECT_SLUG_PATTERN, {
    message: "slug 仅允许小写字母、数字与连字符，且不得以连字符开头或结尾",
  });

export const createProjectBodySchema = z.strictObject({
  slug: projectSlugSchema,
  name: z
    .string()
    .min(1)
    .max(MAX_PROJECT_NAME_LENGTH)
    .refine((value) => value.trim().length > 0, { message: "name 不能为空白" }),
  intro: z.string().max(MAX_PROJECT_INTRO_LENGTH).optional(),
});

export type CreateProjectBody = z.output<typeof createProjectBodySchema>;

export function parseCreateProjectBody(input: unknown): ParseResult<CreateProjectBody> {
  return parseWith(createProjectBodySchema, input);
}

/** 02 §3.1：项目设置只允许改名称与简介，slug 不可改（严格对象拒绝未知字段）。 */
export const updateProjectBodySchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(MAX_PROJECT_NAME_LENGTH)
    .refine((value) => value.trim().length > 0, { message: "name 不能为空白" }),
  intro: z.string().max(MAX_PROJECT_INTRO_LENGTH).nullable(),
});

export type UpdateProjectBody = z.output<typeof updateProjectBodySchema>;

export function parseUpdateProjectBody(input: unknown): ParseResult<UpdateProjectBody> {
  return parseWith(updateProjectBodySchema, input);
}

export const createBranchBodySchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(MAX_BRANCH_NAME_LENGTH)
    .refine(hasNoControlCharacters, { message: "分支名不得包含控制字符" }),
});

export type CreateBranchBody = z.output<typeof createBranchBodySchema>;

export function parseCreateBranchBody(input: unknown): ParseResult<CreateBranchBody> {
  return parseWith(createBranchBodySchema, input);
}

export const branchCommitParagraphSchema = z.strictObject({
  paragraph_id: opaqueIdSchema.nullable(),
  content: z.string(),
});

export type BranchCommitParagraphBody = z.output<typeof branchCommitParagraphSchema>;

const hasUniqueParagraphIds = (items: readonly BranchCommitParagraphBody[]): boolean => {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.paragraph_id === null) {
      continue;
    }
    if (seen.has(item.paragraph_id)) {
      return false;
    }
    seen.add(item.paragraph_id);
  }
  return true;
};

/** 02 §3.1：数组顺序即 position；省略的基线段落由命令层补 tombstone。 */
export const branchCommitBodySchema = z.strictObject({
  paragraphs: z
    .array(branchCommitParagraphSchema)
    .refine(hasUniqueParagraphIds, { message: "paragraph_id 不得重复" }),
});

export type BranchCommitBody = z.output<typeof branchCommitBodySchema>;

export function parseBranchCommitBody(input: unknown): ParseResult<BranchCommitBody> {
  return parseWith(branchCommitBodySchema, input);
}
