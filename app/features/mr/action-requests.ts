// 入口 id → 写请求的纯映射。入口集合与状态×身份表见 app/shared/mr/actions.ts（03-frontend §2、§3）；
// 请求路径与 body 键集以后端路由为准（app/api/projects/[slug]/merge-requests/**）。
// 本文件只构造方法与路径/body，不发送请求、不读取会话、不推断权限（03-frontend §1）。

import type { MrEntryId } from "../../shared/mr/actions";

export type MrEntryParamKind = "none" | "assignee_id" | "merge_token" | "collaborator_panel";

export interface MrEntryRequestParams {
  readonly slug: string;
  readonly mrId: string;
  readonly expectedMainRevisionToken?: string | null | undefined;
  readonly clientRequestId?: string | null | undefined;
  readonly assigneeId?: string | null | undefined;
  readonly userId?: string | null | undefined;
}

export interface MrRequestSpec {
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

/** MR 级接口前缀；slug 与 mrId 一律 URL 编码（01-common §7：对外的标识都是不透明字符串）。 */
export const mrApiBase = (slug: string, mrId: string): string =>
  `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}`;

/**
 * 合并幂等键：合并接口使用 body 的 client_request_id（07-engineering-standards §6）。
 * 浏览器不支持 randomUUID 时退化为时间戳 + 随机串，仍保证单次提交唯一。
 */
export const createClientRequestId = (): string => {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `mr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

// 无 body 的 POST 端点：方法与路径即可确定请求。
const SIMPLE_ENDPOINTS: Partial<Record<MrEntryId, string>> = {
  "revoke-assignment": "unassign",
  approve: "approve",
  "request-changes": "request-changes",
  "reject-assignment": "reject-assignment",
  resubmit: "resubmit",
  "resolve-and-resubmit": "resolve-conflict",
  return: "return",
  close: "close",
  withdraw: "withdraw",
  "end-request-withdraw": "withdraw",
  "end-request-close": "close",
};

/** 该入口需要页面提供哪类参数；none 表示可直接发出请求。 */
export const mrEntryParamKind = (entryId: MrEntryId): MrEntryParamKind => {
  if (entryId === "assign-reviewer" || entryId === "reassign") {
    return "assignee_id";
  }
  if (entryId === "merge") {
    return "merge_token";
  }
  if (entryId === "manage-collaborators") {
    return "collaborator_panel";
  }
  return "none";
};

const nonEmpty = (value: string | null | undefined): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * 入口 id → 请求。参数缺失时返回 null（由页面给出输入框或禁用原因，不猜数据）；
 * manage-collaborators 是面板入口，不是单一请求，返回 null，改用 add/removeCollaboratorRequest。
 */
export const mrEntryRequest = (
  entryId: MrEntryId,
  params: MrEntryRequestParams,
): MrRequestSpec | null => {
  const base = mrApiBase(params.slug, params.mrId);

  const simpleEndpoint = SIMPLE_ENDPOINTS[entryId];
  if (simpleEndpoint !== undefined) {
    return { method: "POST", path: `${base}/${simpleEndpoint}`, body: null };
  }

  if (entryId === "assign-reviewer" || entryId === "reassign") {
    const assigneeId = nonEmpty(params.assigneeId);
    if (assigneeId === null) {
      return null;
    }
    return { method: "POST", path: `${base}/assign`, body: { assignee_id: assigneeId } };
  }

  if (entryId === "merge") {
    const token = nonEmpty(params.expectedMainRevisionToken);
    const clientRequestId = nonEmpty(params.clientRequestId);
    if (token === null || clientRequestId === null) {
      return null;
    }
    return {
      method: "POST",
      path: `${base}/merge`,
      body: {
        expected_main_revision_token: token,
        client_request_id: clientRequestId,
      },
    };
  }

  return null;
};

/** 新增协作者：POST .../[mrId]/collaborators { user_id }（后端路由见 app/api/.../collaborators/route.ts）。 */
export const addCollaboratorRequest = (params: {
  readonly slug: string;
  readonly mrId: string;
  readonly userId?: string | null | undefined;
}): MrRequestSpec | null => {
  const userId = nonEmpty(params.userId);
  if (userId === null) {
    return null;
  }
  return {
    method: "POST",
    path: `${mrApiBase(params.slug, params.mrId)}/collaborators`,
    body: { user_id: userId },
  };
};

/** 移除协作者：DELETE .../[mrId]/collaborators/[userId]；DELETE 允许缺省 body。 */
export const removeCollaboratorRequest = (params: {
  readonly slug: string;
  readonly mrId: string;
  readonly userId?: string | null | undefined;
}): MrRequestSpec | null => {
  const userId = nonEmpty(params.userId);
  if (userId === null) {
    return null;
  }
  return {
    method: "DELETE",
    path: `${mrApiBase(params.slug, params.mrId)}/collaborators/${encodeURIComponent(userId)}`,
    body: null,
  };
};
