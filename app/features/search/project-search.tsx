"use client";

import Link from "next/link";
import { useEffect, type FormEvent } from "react";

import { Chip, EmptyBlock } from "../ui/blocks";
import type { ProjectSearchItem } from "../../shared/api/types";
import { AsyncState } from "../../shared/ui/async-state";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { searchItemHref, searchItemKey, searchItemSourceLabel } from "./item-link";
import { useProjectSearch } from "./use-project-search";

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
    <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={onSubmit} noValidate>
      <div className="flex flex-1 flex-col gap-1.5">
        <label
          htmlFor="project-search-q"
          className="text-[12px] font-medium text-on-surface-secondary"
        >
          搜索关键词
        </label>
        <input
          id="project-search-q"
          name="q"
          className="glass-input h-11"
          placeholder="搜索段落、分支或评论内容…"
          value={input}
          disabled={loading}
          onChange={(event) => onInputChange(event.target.value)}
        />
        <p className="text-[11px] text-on-surface-subtle">1–100 个字符</p>
        {validationError === null ? null : (
          <p role="alert" className="text-body-sm text-secondary">
            {validationError}
          </p>
        )}
      </div>
      <Button type="submit" variant="primary" className="sm:h-11" disabled={loading}>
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
        className="glass-inset block rounded-xl px-4 py-3 transition-colors hover:border-outline-variant hover:bg-white/[0.07]"
      >
        <div className="flex flex-wrap items-center gap-2">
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
        <p className="mt-2 whitespace-pre-wrap text-body-md text-on-surface">{item.snippet}</p>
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
    <ul className="space-y-2">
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

  useEffect(() => {
    // 顶栏搜索跳转带 #project-search，落页后立即聚焦输入框（03-frontend §4.2）。
    if (window.location.hash !== "#project-search") return;
    const input = document.getElementById("project-search-q");
    input?.scrollIntoView({ block: "center" });
    if (input instanceof HTMLInputElement) input.focus();
  }, []);

  return (
    <div id="project-search" className="scroll-mt-24 space-y-4">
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
