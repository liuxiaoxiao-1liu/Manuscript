import type { ErrorCode } from "@contracts/enums";

import { errorPolicy } from "../errors/policy";
import { cx } from "./cx";

export interface ErrorNoticeProps {
  code: ErrorCode;
  requestId: string;
  message?: string | undefined;
  className?: string | undefined;
}

/**
 * 原位错误提示。403 与各类业务码都停在本页，不跳转（03-frontend §4）；
 * 404 由页面统一处理成「资源不存在」页，不走这里（03 §4、§12）。
 * 文案取 errorPolicy，见 03 §11 与 04 §3.4；requestId 以小字展示便于报障（01 §8）。
 */
export function ErrorNotice({ code, requestId, message, className }: ErrorNoticeProps) {
  const policy = errorPolicy(code);
  return (
    <div
      role="alert"
      className={cx(
        "flex flex-col gap-1 rounded-md border border-secondary/70 bg-secondary-fixed px-4 py-3 text-body-sm text-on-secondary-fixed",
        className,
      )}
    >
      <p>{message ?? policy.message}</p>
      <p className="font-mono text-code-sm text-on-secondary-fixed">请求编号 {requestId}</p>
    </div>
  );
}
