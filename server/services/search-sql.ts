/**
 * 项目内搜索的 SQL 构造：三类可见性裁剪与 UNION ALL 组合（02 §10）。
 * 行为口径见 01 §5 第 19 行、01 §9 第 8 项。
 */
import { or, sql, type SQL } from "drizzle-orm";

import type { BranchVisibilityScope, MrVisibilityScope } from "@server/domain";
import { BRANCH_COMMIT_SOURCE, MAIN_REVISION_SOURCE } from "@server/repositories";

export const SNIPPET_MAX_LENGTH = 200;

function orConditions(conditions: readonly SQL[]): SQL {
  const combined = or(...conditions);
  return combined ?? sql`false`;
}

function branchScopeCondition(scope: BranchVisibilityScope): SQL {
  if (scope.kind === "all") {
    return sql`true`;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("owner")) {
    parts.push(sql`b.owner_id = ${scope.userId}`);
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(sql`exists (
      select 1 from merge_request_collaborators mrc
      join merge_requests mr_branch on mr_branch.id = mrc.mr_id
      where mr_branch.branch_id = b.id
        and mr_branch.project_id = b.project_id
        and mrc.user_id = ${scope.userId}
    )`);
  }
  if (scope.relations.includes("assignee")) {
    parts.push(sql`exists (
      select 1 from merge_requests mr_branch
      where mr_branch.branch_id = b.id
        and mr_branch.project_id = b.project_id
        and mr_branch.assignee_id = ${scope.userId}
    )`);
  }
  return orConditions(parts);
}

function mrScopeCondition(scope: MrVisibilityScope): SQL {
  if (scope.kind === "all") {
    return sql`true`;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("author")) {
    parts.push(sql`mr.author_id = ${scope.userId}`);
  }
  if (scope.relations.includes("assignee")) {
    parts.push(sql`mr.assignee_id = ${scope.userId}`);
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(sql`exists (
      select 1 from merge_request_collaborators mrc
      where mrc.mr_id = mr.id and mrc.user_id = ${scope.userId}
    )`);
  }
  return orConditions(parts);
}

export interface SearchShape {
  readonly projectId: string;
  readonly mainRevisionSeq: number;
  readonly pattern: string;
  readonly branchScope: BranchVisibilityScope;
  readonly mrScope: MrVisibilityScope;
}

function buildMainSearchSelect(shape: SearchShape): SQL {
  return sql`
    select 'paragraph'::text as kind,
           'main'::text as source,
           null::text as branch_id,
           pv.paragraph_id::text as paragraph_id,
           null::text as mr_id,
           null::text as comment_id,
           left(pv.content, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('0:main:' || lpad(pv.position::text, 10, '0') || ':' || pv.paragraph_id) as sort_key,
           ('main:' || pv.paragraph_id) as row_id
    from paragraph_versions pv
    where pv.project_id = ${shape.projectId}
      and pv.source_type = ${MAIN_REVISION_SOURCE}
      and pv.source_id = ${String(shape.mainRevisionSeq)}
      and pv.is_tombstone = false
      and pv.content ilike ${shape.pattern} escape '\\'
  `;
}

function buildBranchSearchSelect(shape: SearchShape): SQL {
  return sql`
    select 'paragraph'::text as kind,
           'branch'::text as source,
           b.id::text as branch_id,
           pv.paragraph_id::text as paragraph_id,
           null::text as mr_id,
           null::text as comment_id,
           left(pv.content, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('1:branch:' || b.id || ':' || lpad(pv.position::text, 10, '0') || ':' || pv.paragraph_id) as sort_key,
           ('branch:' || b.id || ':' || pv.paragraph_id) as row_id
    from branches b
    join lateral (
      select bc.id from branch_commits bc where bc.branch_id = b.id order by bc.seq desc limit 1
    ) head on true
    join paragraph_versions pv
      on pv.project_id = b.project_id
     and pv.source_type = ${BRANCH_COMMIT_SOURCE}
     and pv.source_id = head.id
    where b.project_id = ${shape.projectId}
      and pv.is_tombstone = false
      and pv.content ilike ${shape.pattern} escape '\\'
      and ${branchScopeCondition(shape.branchScope)}
  `;
}

function buildCommentSearchSelect(shape: SearchShape): SQL {
  return sql`
    select 'comment'::text as kind,
           null::text as source,
           null::text as branch_id,
           null::text as paragraph_id,
           mr.id::text as mr_id,
           c.id::text as comment_id,
           left(c.body, ${SNIPPET_MAX_LENGTH}::int) as snippet,
           ('2:comment:' || mr.id || ':' || c.id) as sort_key,
           ('comment:' || c.id) as row_id
    from comments c
    join merge_requests mr on mr.id = c.mr_id
    where mr.project_id = ${shape.projectId}
      and c.body ilike ${shape.pattern} escape '\\'
      and ${mrScopeCondition(shape.mrScope)}
  `;
}

/**
 * 三类结果按统一列 `UNION ALL`：排序键前缀 `0:main` / `1:branch` / `2:comment`，
 * 保证顺序稳定且不依赖随机 UUID 的时间戳；`row_id` 提供复合游标的第二列。
 */
export function buildSearchUnionSql(shape: SearchShape): SQL {
  return sql`${buildMainSearchSelect(shape)} union all ${buildBranchSearchSelect(shape)} union all ${buildCommentSearchSelect(shape)}`;
}
