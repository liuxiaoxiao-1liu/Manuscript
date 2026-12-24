"use client";

import { notFound, useRouter } from "next/navigation";
import { useRef, useState } from "react";

import {
  classifyActionError,
  type ActionErrorDecision,
} from "../../../../../features/mr/action-error";
import { mrApiBase } from "../../../../../features/mr/action-requests";
import { sendWriteRequest } from "../../../../../features/write/write-client";
import { ApiError } from "../../../../../shared/api/client";
import { Button } from "../../../../../shared/ui/button";
import { ErrorNotice } from "../../../../../shared/ui/error-notice";
import { buildLoginHref } from "../../../../_lib/page-auth";

export interface ResolveConflictButtonProps {
  readonly slug: string;
  readonly mrId: string;
}

/** 02 §9 受限版冲突面板动作：发起人「解决后重新提交」（T9），成功后回到 MR 详情。 */
export function ResolveConflictButton({ slug, mrId }: ResolveConflictButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ActionErrorDecision | null>(null);
  const pendingRef = useRef(false);
  const currentPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}/conflicts`;

  const handleClick = async (): Promise<void> => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await sendWriteRequest<void>({
        method: "POST",
        path: `${mrApiBase(slug, mrId)}/resolve-conflict`,
        body: null,
      });
      router.push(`/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`);
      router.refresh();
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      const decision = classifyActionError(cause);
      setError(decision);
      if (decision.redirect === "login") {
        router.push(buildLoginHref(currentPath));
      } else if (decision.redirect === "notFound") {
        notFound();
      } else if (decision.refresh) {
        router.refresh();
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  return (
    <div className="mt-md flex flex-col gap-sm">
      <div>
        <Button variant="primary" size="md" disabled={pending} onClick={() => void handleClick()}>
          {pending ? "提交中…" : "解决后重新提交"}
        </Button>
      </div>
      {error === null ? null : (
        <ErrorNotice code={error.code} requestId={error.requestId} message={error.message} />
      )}
    </div>
  );
}
