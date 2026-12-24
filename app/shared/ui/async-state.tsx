import { Button } from "./button";
import { cx } from "./cx";

export type AsyncStateKind = "loading" | "empty" | "error";

export interface AsyncStateProps {
  state: AsyncStateKind;
  message?: string | undefined;
  requestId?: string | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

const DEFAULT_MESSAGES: Record<AsyncStateKind, string> = {
  loading: "加载中…",
  empty: "暂无内容",
  error: "加载失败，请稍后重试",
};

/**
 * 数据区块的加载 / 空 / 错误三态，见 07 §9「三态」与 03 §11（错误提示带 requestId）。
 * 文案默认值只作兜底：具体空态文案由页面按 04 §3.3 传入。
 */
export function AsyncState({ state, message, requestId, onRetry, className }: AsyncStateProps) {
  const text = message ?? DEFAULT_MESSAGES[state];
  if (state === "error") {
    return (
      <div
        role="alert"
        className={cx(
          "flex flex-col gap-2 rounded-md border border-secondary/70 bg-secondary-fixed px-4 py-3 text-body-sm text-on-secondary-fixed",
          className,
        )}
      >
        <p>{text}</p>
        {requestId === undefined ? null : (
          <p className="font-mono text-code-sm text-on-secondary-fixed">请求编号 {requestId}</p>
        )}
        {onRetry === undefined ? null : (
          <div>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              重试
            </Button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx("flex flex-col gap-2 py-10 text-body-sm text-on-surface-variant", className)}
    >
      {state === "loading" ? (
        <>
          <span>{text}</span>
          <span className="h-2 w-full animate-pulse rounded bg-surface-container" />
          <span className="h-2 w-full animate-pulse rounded bg-surface-container" />
        </>
      ) : (
        <span>{text}</span>
      )}
    </div>
  );
}
