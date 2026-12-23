export interface PageQuery {
  cursor?: string | null | undefined;
  snapshot_token?: string | null | undefined;
}

export interface CursorEnvelope {
  next_cursor: string | null;
  snapshot_token: string;
}

export const readQueryValue = (value: string | string[] | undefined): string | null => {
  if (value === undefined) return null;
  if (Array.isArray(value)) {
    const first = value[0];
    return first === undefined || first.length === 0 ? null : first;
  }
  return value.length === 0 ? null : value;
};

// 游标与快照令牌原样透传，不解析不拼接（03-frontend.md §5）。
export const pageHref = (basePath: string, query: PageQuery): string => {
  const params = new URLSearchParams();
  if (query.cursor !== null && query.cursor !== undefined && query.cursor.length > 0) {
    params.set("cursor", query.cursor);
  }
  if (
    query.snapshot_token !== null &&
    query.snapshot_token !== undefined &&
    query.snapshot_token.length > 0
  ) {
    params.set("snapshot_token", query.snapshot_token);
  }
  const search = params.toString();
  return search.length === 0 ? basePath : `${basePath}?${search}`;
};

export const nextPageHref = (basePath: string, envelope: CursorEnvelope): string | null => {
  const cursor = envelope.next_cursor;
  if (cursor === null || cursor.length === 0) return null;
  return pageHref(basePath, { cursor, snapshot_token: envelope.snapshot_token });
};
