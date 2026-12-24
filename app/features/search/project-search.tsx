"use client";

import Link from "next/link";
import type { FormEvent } from "react";

import { Chip, EmptyBlock } from "../ui/blocks";
import type { ProjectSearchItem } from "../../shared/api/types";
import { AsyncState } from "../../shared/ui/async-state";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { searchItemHref, searchItemKey, searchItemSourceLabel } from "./item-link";
import { useProjectSearch } from "./use-project-search";

const INPUT_CLASSES =
  "w-full rounded border border-outline-variant bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

export interface ProjectSearchProps {
  readonly slug: string;
  readonly loginHref: string;
}

interface SearchFormProps {
  readonly input: string;
  readonly loading: boolean;
  readonly validationError: string | null;
  readonly onInputChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function SearchForm({ input, loading, validationError, onInputChange, onSubmit }: SearchFormProps) {
  return (
    <form className="flex flex-col gap-sm sm:flex-row sm:items-end" onSubmit={onSubmit} noValidate>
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
          onChange={(event) => onInputChange(event.target.value)}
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
  );
}

function SearchResultItem({
  slug,
  item,
}: {
  readonly slug: string;
  readonly item: ProjectSearchItem;
}) {
  return (
    <li>
      <Link
        href={searchItemHref(slug, item)}
        className="block rounded border border-outline-variant bg-surface-container-lowest p-md backdrop-blur-sm hover:bg-surface-container"
      >
        <div className="flex flex-wrap items-center gap-sm">
          <Chip>{searchItemSourceLabel(item)}</Chip>
          {item.kind === "comment" ? (
            <span className="font-mono text-code-sm text-on-surface-variant">{item.mr_id}</span>
          ) : null}
          {item.kind === "paragraph" && item.source === "branch" ? (
            <span className="font-mono text-code-sm text-on-surface-variant">{item.branch_id}</span>
          ) : null}
          {item.kind === "paragraph" ? (
            <span className="font-mono text-code-sm text-on-surface-variant">
              {item.paragraph_id}
            </span>
          ) : null}
        </div>
        <p className="mt-sm whitespace-pre-wrap text-body-md text-on-surface">{item.snippet}</p>
      </Link>
    </li>
  );
}

function SearchResultList({
  slug,
  items,
}: {
  readonly slug: string;
  readonly items: readonly ProjectSearchItem[];
}) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-sm">
      {items.map((item) => (
        <SearchResultItem key={searchItemKey(item)} slug={slug} item={item} />
      ))}
    </ul>
  );
}

/** 项目内搜索：q 1–100，结果按段落/分支/评论三类渲染并透传列表信封。 */
export function ProjectSearch({ slug, loginHref }: ProjectSearchProps) {
  const { state, submit, loadNextPage } = useProjectSearch(slug, loginHref);
  const { query, items, total, nextCursor, loading, error } = state;

  return (
    <div className="space-y-md">
      <SearchForm
        input={state.input}
        loading={loading}
        validationError={state.validationError}
        onInputChange={state.setInput}
        onSubmit={submit}
      />

      {loading && items.length === 0 ? <AsyncState state="loading" /> : null}
      {error === null ? null : <ErrorNotice code={error.code} requestId={error.requestId} />}
      {query === null && !loading && error === null ? (
        <p className="text-body-sm text-on-surface-variant">输入关键词搜索项目内段落与评论。</p>
      ) : null}
      {query !== null && !loading && error === null && items.length === 0 ? (
        <EmptyBlock message="未找到匹配结果" />
      ) : null}
      <SearchResultList slug={slug} items={items} />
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
