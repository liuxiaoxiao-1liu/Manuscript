"use client";

import { notFound, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type RefObject,
  type SetStateAction,
} from "react";

import { shouldNotFound, shouldRedirectToLogin } from "../http/classify";
import { ApiError, apiFetch } from "../../shared/api/client";
import type { ProjectSearchItem, ProjectSearchResult } from "../../shared/api/types";
import {
  buildSearchPath,
  createSearchRequestSequence,
  validateSearchQueryInput,
  type SearchRequestSequence,
} from "./query";

type SearchRouter = ReturnType<typeof useRouter>;

type SearchLoadResult =
  | { readonly kind: "ok"; readonly data: ProjectSearchResult }
  | { readonly kind: "failure"; readonly error: ApiError };

export interface SearchState {
  readonly input: string;
  readonly setInput: Dispatch<SetStateAction<string>>;
  readonly query: string | null;
  readonly setQuery: Dispatch<SetStateAction<string | null>>;
  readonly items: ProjectSearchItem[];
  readonly setItems: Dispatch<SetStateAction<ProjectSearchItem[]>>;
  readonly total: number;
  readonly setTotal: Dispatch<SetStateAction<number>>;
  readonly nextCursor: string | null;
  readonly setNextCursor: Dispatch<SetStateAction<string | null>>;
  readonly snapshotToken: string | null;
  readonly setSnapshotToken: Dispatch<SetStateAction<string | null>>;
  readonly loading: boolean;
  readonly setLoading: Dispatch<SetStateAction<boolean>>;
  readonly error: ApiError | null;
  readonly setError: Dispatch<SetStateAction<ApiError | null>>;
  readonly validationError: string | null;
  readonly setValidationError: Dispatch<SetStateAction<string | null>>;
  readonly clearResults: () => void;
}

interface SearchContext {
  readonly slug: string;
  readonly loginHref: string;
  readonly router: SearchRouter;
  readonly requestSequence: RefObject<SearchRequestSequence>;
  readonly mountedRef: RefObject<boolean>;
  readonly state: SearchState;
}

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

function useSearchState(): SearchState {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<ProjectSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [snapshotToken, setSnapshotToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const clearResults = useCallback((): void => {
    setQuery(null);
    setItems([]);
    setTotal(0);
    setNextCursor(null);
    setSnapshotToken(null);
  }, []);

  return {
    input,
    setInput,
    query,
    setQuery,
    items,
    setItems,
    total,
    setTotal,
    nextCursor,
    setNextCursor,
    snapshotToken,
    setSnapshotToken,
    loading,
    setLoading,
    error,
    setError,
    validationError,
    setValidationError,
    clearResults,
  };
}

function syncQueryToUrl(nextQuery: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (nextQuery === null) {
    url.searchParams.delete("q");
  } else {
    url.searchParams.set("q", nextQuery);
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function resolveSearchFailure(error: ApiError, router: SearchRouter, loginHref: string): boolean {
  if (shouldRedirectToLogin(error.code)) {
    router.push(loginHref);
    return true;
  }
  if (shouldNotFound(error.code)) {
    notFound();
    return true;
  }
  return false;
}

async function loadSearchPage(
  ctx: SearchContext,
  nextQuery: string,
  cursor: string | null,
  token: string | null,
): Promise<void> {
  const requestId = ctx.requestSequence.current.next();
  ctx.state.setLoading(true);
  ctx.state.setError(null);
  const result = await readSearchPage(ctx.slug, nextQuery, cursor, token);
  if (!ctx.mountedRef.current || !ctx.requestSequence.current.isLatest(requestId)) return;
  ctx.state.setLoading(false);
  if (result.kind === "failure") {
    if (!resolveSearchFailure(result.error, ctx.router, ctx.loginHref)) {
      ctx.state.setError(result.error);
    }
    return;
  }
  ctx.state.setQuery(nextQuery);
  if (cursor === null) {
    syncQueryToUrl(nextQuery);
  }
  ctx.state.setItems(result.data.items);
  ctx.state.setTotal(result.data.total);
  ctx.state.setNextCursor(result.data.next_cursor);
  ctx.state.setSnapshotToken(result.data.snapshot_token);
}

function useDeepLinkRestore(ctx: SearchContext): void {
  // 深链恢复：首次挂载时若 URL 带 q，异步回填并查询一次（微任务中执行，避免渲染阶段副作用）。
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q");
    if (initial === null) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || !ctx.mountedRef.current) return;
      ctx.state.setInput(initial);
      const validation = validateSearchQueryInput(initial);
      if (!validation.ok) return;
      ctx.state.clearResults();
      void loadSearchPage(ctx, validation.value, null, null);
    });
    return () => {
      cancelled = true;
    };
    // 只在首次挂载恢复一次；loadSearchPage 闭包引用的 state 在首次挂载时均为初始值。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅首次挂载读取 URL 深链 q
  }, []);
}

function useSearchActions(ctx: SearchContext): {
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
  readonly loadNextPage: () => void;
} {
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const validation = validateSearchQueryInput(ctx.state.input);
    if (!validation.ok) {
      // 校验失败不发请求，同时作废在途查询并清空旧结果，避免旧结果与错误提示混在一起（03 §5.3）。
      ctx.requestSequence.current.next();
      ctx.state.setLoading(false);
      ctx.state.setValidationError(validation.message);
      ctx.state.setError(null);
      ctx.state.clearResults();
      syncQueryToUrl(null);
      return;
    }
    ctx.state.setValidationError(null);
    ctx.state.clearResults();
    void loadSearchPage(ctx, validation.value, null, null);
  };

  const loadNextPage = (): void => {
    const { query, nextCursor, loading } = ctx.state;
    if (query === null || nextCursor === null || loading) return;
    void loadSearchPage(ctx, query, nextCursor, ctx.state.snapshotToken);
  };

  return { submit, loadNextPage };
}

export function useProjectSearch(
  slug: string,
  loginHref: string,
): {
  readonly state: SearchState;
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
  readonly loadNextPage: () => void;
} {
  const router = useRouter();
  const state = useSearchState();
  const requestSequence = useRef(createSearchRequestSequence());
  const mountedRef = useRef(true);

  // 卸载后作废在途请求，避免卸载后 setState。
  useEffect(() => {
    const sequence = requestSequence.current;
    return () => {
      mountedRef.current = false;
      sequence.next();
    };
  }, []);

  const ctx: SearchContext = { slug, loginHref, router, requestSequence, mountedRef, state };
  useDeepLinkRestore(ctx);
  const { submit, loadNextPage } = useSearchActions(ctx);
  return { state, submit, loadNextPage };
}
