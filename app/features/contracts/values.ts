import {
  ERROR_CODE,
  MR_STATUS,
  PROJECT_ROLE,
  type ErrorCode,
  type ProjectRole,
} from "@contracts/enums";

// 枚举值只能来自 contracts 生成物（AGENTS.md D-10、eslint.config.mjs 禁用裸字面量）。
const toValueMap = <Value extends string>(
  values: readonly Value[],
): Readonly<Record<Value, Value>> => {
  const map = {} as Record<Value, Value>;
  for (const value of values) {
    map[value] = value;
  }
  return map;
};

export const STATUS = toValueMap(MR_STATUS);
export const ERROR = toValueMap<ErrorCode>(ERROR_CODE);
export const ROLE = toValueMap<ProjectRole>(PROJECT_ROLE);

const ROLE_LABELS = {
  OWNER: "主编",
  AUTHOR: "作者",
  REVIEWER: "审稿人",
  READER: "读者",
} satisfies Record<ProjectRole, string>;

export const roleLabel = (role: ProjectRole): string => ROLE_LABELS[role];
