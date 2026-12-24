import type { WriteErrorDecision } from "./error-routing";

export interface WriteFailureHandlers {
  readonly onLogin: () => void;
  readonly onNotFound: () => void;
  readonly onReadOnly?: () => void;
}

/** 写失败分流统一执行跳转/回调，避免各表单重复 switch（03-frontend §4）。 */
export function handleWriteFailure(
  decision: WriteErrorDecision | null,
  handlers: WriteFailureHandlers,
): void {
  if (decision === null) return;
  if (decision.kind === "login") {
    handlers.onLogin();
  } else if (decision.kind === "notFound") {
    handlers.onNotFound();
  } else if (decision.kind === "readOnly") {
    handlers.onReadOnly?.();
  }
}
