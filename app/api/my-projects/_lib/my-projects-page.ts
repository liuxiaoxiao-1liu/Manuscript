/**
 * 「我的项目」的路由层分页（02 §10、03 §5、01 §7 列表信封）。
 *
 * 现有服务函数 `listMyProjects` 只返回可见集合与总数、不接受分页入参（见交付说明的
 * 服务层缺口登记）；这里不改变可见集合，只对服务层已裁剪后的列表做游标切片，
 * 页大小与 snapshot_token 校验仍复用服务层的 `resolvePageQuery`。
 */
import { ERROR_CODES, HttpBoundaryError, createCursorCodec, type ListEnvelope } from "@server/http";
import {
  resolvePageQuery,
  type MyProjectEntryView,
  type MyProjectListResult,
  type PageQuery,
} from "@server/services";

const MY_PROJECTS_SCOPE = "my_projects";

export interface MyProjectsPageDeps {
  readonly secret: string;
  readonly now?: Date;
}

function invalidCursor(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_cursor, { cause: { reason } });
}

export function pageMyProjects(
  result: MyProjectListResult,
  userId: string,
  query: PageQuery,
  deps: MyProjectsPageDeps,
): ListEnvelope<MyProjectEntryView> {
  const page = resolvePageQuery(query, {
    scope: MY_PROJECTS_SCOPE,
    userId,
    secret: deps.secret,
    now: deps.now ?? new Date(),
  });

  const all = [...result.items];
  let start = 0;
  if (page.cursor !== null) {
    const anchor = all.findIndex((item) => item.project_id === page.cursor?.id);
    if (anchor < 0) {
      throw invalidCursor("anchor-missing");
    }
    start = anchor + 1;
  }

  const end = Math.min(start + page.pageSize, all.length);
  const items = all.slice(start, end);
  const last = items.at(-1);
  const nextCursor =
    end < all.length && last !== undefined
      ? createCursorCodec(deps.secret).encode({ sortKey: String(end - 1), id: last.project_id })
      : null;

  return {
    items,
    total: result.total,
    next_cursor: nextCursor,
    snapshot_token: page.snapshotToken,
  };
}
