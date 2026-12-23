export interface NotificationTargetInput {
  resource_type: string;
  resource_id: string;
  project_id: string | null;
  project_slug: string | null;
}

// 通知跳转只允许站内相对路径（07-engineering-standards.md §14），避免开放重定向。
export const isInternalPath = (path: string | null): path is string => {
  if (path === null) return false;
  if (!path.startsWith("/")) return false;
  if (path.startsWith("//")) return false;
  if (path.startsWith("/\\")) return false;
  return true;
};

const MR_RESOURCE_TYPES: ReadonlySet<string> = new Set(["mr", "merge_request"]);
const PROJECT_RESOURCE_TYPES: ReadonlySet<string> = new Set(["project"]);

// 01-common §7：对外寻址项目只用 slug，不暴露内部 ID。
const buildTarget = (item: NotificationTargetInput): string | null => {
  if (item.project_slug !== null && MR_RESOURCE_TYPES.has(item.resource_type)) {
    return `/projects/${encodeURIComponent(item.project_slug)}/mrs/${encodeURIComponent(item.resource_id)}`;
  }
  if (item.project_slug !== null && PROJECT_RESOURCE_TYPES.has(item.resource_type)) {
    return `/projects/${encodeURIComponent(item.project_slug)}`;
  }
  return null;
};

// 02-backend §2 限定 resource_type 取值域为 merge_request / project / invitation；
// 邀请通知的 resource_id 是邀请记录 ID，兑换令牌只在创建时出现一次、无法从 ID 还原，
// 因此邀请类通知不生成链接（03-frontend §7），未识别类型同理返回 null。
export const notificationTarget = (item: NotificationTargetInput): string | null => {
  const path = buildTarget(item);
  return isInternalPath(path) ? path : null;
};
