// 项目内搜索的查询参数构造与前置校验（03-frontend §5、02-backend §10/§11）。

import { buildListQuery, type ListParams } from "../../shared/api/client";

export const SEARCH_QUERY_MIN_LENGTH = 1;
export const SEARCH_QUERY_MAX_LENGTH = 100;
export const SEARCH_QUERY_LENGTH_MESSAGE = "搜索关键词需为 1–100 个字符";

export type SearchQueryValidation =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly message: string };

export const validateSearchQueryInput = (raw: string): SearchQueryValidation => {
  const value = raw.trim();
  if (value.length < SEARCH_QUERY_MIN_LENGTH || value.length > SEARCH_QUERY_MAX_LENGTH) {
    return { ok: false, message: SEARCH_QUERY_LENGTH_MESSAGE };
  }
  return { ok: true, value };
};

export interface SearchPathParams {
  readonly q: string;
  readonly cursor?: string | null | undefined;
  readonly snapshotToken?: string | null | undefined;
  readonly pageSize?: number | undefined;
}

export const searchApiPath = (slug: string): string =>
  `/api/projects/${encodeURIComponent(slug)}/search`;

/** q 归一化去首尾空白后编码；cursor / snapshot_token / page_size 透传给 buildListQuery。 */
export const buildSearchPath = (slug: string, params: SearchPathParams): string => {
  const q = params.q.trim();
  const base = `${searchApiPath(slug)}?q=${encodeURIComponent(q)}`;
  const paging: ListParams = {
    ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
    ...(params.snapshotToken === undefined ? {} : { snapshotToken: params.snapshotToken }),
    ...(params.pageSize === undefined ? {} : { pageSize: params.pageSize }),
  };
  return buildListQuery(base, paging);
};

export interface SearchRequestSequence {
  /** 发起/作废一次查询，返回此次查询的序号；只有最新序号的结果才允许落地。 */
  next(): number;
  /** 过期响应（快速连续提交或校验失败作废旧查询）应被忽略。 */
  isLatest(token: number): boolean;
}

/** 搜索请求竞态保护：连续提交时只采纳最后一次请求的响应。 */
export const createSearchRequestSequence = (): SearchRequestSequence => {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    isLatest(token) {
      return token === latest;
    },
  };
};
