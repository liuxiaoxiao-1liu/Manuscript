"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { shouldNotFound, shouldRedirectToLogin } from "../http/classify";
import { Chip, EmptyBlock } from "../ui/blocks";
import { ApiError, apiFetch } from "../../shared/api/client";
import type { ProjectSearchItem, ProjectSearchResult } from "../../shared/api/types";
import { AsyncState } from "../../shared/ui/async-state";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { buildSearchPath, createSearchRequestSequence, validateSearchQueryInput } from "./query";
import { searchItemHref, searchItemKey, searchItemSourceLabel } from "./item-link";

const INPUT_CLASSES =
  "w-full rounded border border-outline-variant bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

type SearchLoadResult =
  | { readonly kind: "ok"; readonly data: ProjectSearchResult }
  | { readonly kind: "failure"; readonly error: ApiError };

async function readSearchPage(
  slug: string,
  query: string,
  cursor: string | null,
  snapshotToken: string | null,
): Promise<SearchLoadResult> {
  try {
    const path = buildSearchPath(slug, { q: query, cursor, snapshotToken });
    return { kind: "ok", data: await apiFetch<ProjectSearchResult>(path) };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { kind: "failure", error };
  }
}

export interface ProjectSearchProps {
  readonly slug: string;
  readonly loginHref: string;
}

/** 项目内搜索：q 1–100，结果按段落/分支/评论三类渲染并透传列表信封。 */
export function ProjectSearch({ slug, loginHref }: ProjectSearchProps) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<ProjectSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [snapshotToken, setSnapshotToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const requestSequence = useRef(createSearchRequestSequence());

  const clearResults = (): void => {
    setQuery(null);
    setItems([]);
    setTotal(0);
    setNextCursor(null);
    setSnapshotToken(null);
  };

  const loadPage = async (
    nextQuery: string,
    cursor: string | null,
    token: string | null,
  ): Promise<void> => {
    const requestId = requestSequence.current.next();
    setLoading(true);
    setError(null);
    const result = await readSearchPage(slug, nextQuery, cursor, token);
    if (!requestSequence.current.isLatest(requestId)) return;
    setLoading(false);
    if (result.kind === "failure") {
      if (shouldRedirectToLogin(result.error.code)) {
        router.push(loginHref);
        return;
      }
      if (shouldNotFound(result.error.code)) {
        notFound();
        return;
      }
      setError(result.error);
      return;
    }
    setQuery(nextQuery);
    setItems(result.data.items);
    setTotal(result.data.total);
    setNextCursor(result.data.next_cursor);
    setSnapshotToken(result.data.snapshot_token);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const validation = validateSearchQueryInput(input);
    if (!validation.ok) {
      // 校验失败不发请求，同时作废在途查询并清空旧结果，避免旧结果与错误提示混在一起（03 §5.3）。
      requestSequence.current.next();
      setLoading(false);
      setValidationError(validation.message);
      setError(null);
      clearResults();
      return;
    }
    setValidationError(null);
    clearResults();
    void loadPage(validation.value, null, null);
  };

  const loadNextPage = (): void => {
    if (query === null || nextCursor === null || loading) return;
    void loadPage(query, nextCursor, snapshotToken);
  };

  return (
    <div className="space-y-md">
      <form className="flex flex-col gap-sm sm:flex-row sm:items-end" onSubmit={submit} noValidate>
        <div className="flex flex-1 flex-col gap-xs">
          <label htmlFor="project-search-q" className="text-label-md text-on-surface-variant">
            搜索关键词
          </label>
          <input
            id="project-search-q"
            name="q"
            className={INPUT_CLASSES}
            value={input}
            disabled={loading}
            onChange={(event) => setInput(event.target.value)}
          />
          <p className="text-body-sm text-on-surface-variant">1–100 个字符</p>
          {validationError === null ? null : (
            <p role="alert" className="text-body-sm text-secondary">
              {validationError}
            </p>
          )}
        </div>
        <Button type="submit" variant="primary" disabled={loading}>
          {loading ? "搜索中…" : "搜索"}
        </Button>
      </form>

      {loading && items.length === 0 ? <AsyncState state="loading" /> : null}
      {error === null ? null : <ErrorNotice code={error.code} requestId={error.requestId} />}
      {query === null && !loading && error === null ? (
        <p className="text-body-sm text-on-surface-variant">输入关键词搜索项目内段落与评论。</p>
      ) : null}
      {query !== null && !loading && error === null && items.length === 0 ? (
        <EmptyBlock message="未找到匹配结果" />
      ) : null}
      {items.length === 0 ? null : (
        <ul className="space-y-sm">
          {items.map((item) => (
            <li key={searchItemKey(item)}>
              <Link
                href={searchItemHref(slug, item)}
                className="block rounded border border-outline-variant bg-surface-container-lowest p-md backdrop-blur-sm hover:bg-surface-container"
              >
                <div className="flex flex-wrap items-center gap-sm">
                  <Chip>{searchItemSourceLabel(item)}</Chip>
                  {item.kind === "comment" ? (
                    <span className="font-mono text-code-sm text-on-surface-variant">
                      {item.mr_id}
                    </span>
                  ) : null}
                  {item.kind === "paragraph" && item.source === "branch" ? (
                    <span className="font-mono text-code-sm text-on-surface-variant">
                      {item.branch_id}
                    </span>
                  ) : null}
                  {item.kind === "paragraph" ? (
                    <span className="font-mono text-code-sm text-on-surface-variant">
                      {item.paragraph_id}
                    </span>
                  ) : null}
                </div>
                <p className="mt-sm whitespace-pre-wrap text-body-md text-on-surface">
                  {item.snippet}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {query === null || error !== null ? null : (
        <p className="text-body-sm text-on-surface-variant">共 {total} 条结果</p>
      )}
      {nextCursor === null || error !== null ? null : (
        <Button variant="secondary" size="sm" disabled={loading} onClick={loadNextPage}>
          {loading ? "加载中…" : "下一页"}
        </Button>
      )}
    </div>
  );
}
