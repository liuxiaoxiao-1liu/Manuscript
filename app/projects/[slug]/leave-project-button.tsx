"use client";

import { notFound, useRouter } from "next/navigation";
import { useState } from "react";

import { CONFIRM_LEAVE_PROJECT } from "../../features/write/confirm";
import { leaveProjectRequest } from "../../features/write/requests";
import { useWriteAction } from "../../features/write/use-write-action";
import { ConfirmBar, ReadOnlyNotice, WriteErrorNotice } from "../../features/write/write-ui";
import { Button } from "../../shared/ui/button";
import { buildLoginHref } from "../_lib/page-auth";

export function LeaveProjectButton({
  slug,
  currentPath,
  readOnly,
}: {
  readonly slug: string;
  readonly currentPath: string;
  readonly readOnly: boolean;
}) {
  const router = useRouter();
  const action = useWriteAction<unknown>();
  const [confirming, setConfirming] = useState(false);
  const [locked, setLocked] = useState(false);

  const disabled = readOnly || locked;

  const handleConfirm = async (): Promise<void> => {
    if (action.pending) return;
    const result = await action.run("leave-project", leaveProjectRequest({ slug }));
    if (!result.ok) {
      if (result.decision === null) return;
      setConfirming(false);
      if (result.decision.kind === "login") {
        router.push(buildLoginHref(currentPath));
      } else if (result.decision.kind === "notFound") {
        notFound();
      } else if (result.decision.kind === "readOnly") {
        setLocked(true);
      }
      return;
    }
    setConfirming(false);
    router.push("/my-projects");
  };

  if (disabled) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>
        <WriteErrorNotice error={action.error} />
      </div>
    );
  }

  return (
    <div className="space-y-sm">
      <Button
        variant="danger"
        size="sm"
        disabled={action.pending}
        onClick={() => {
          action.clearError();
          setConfirming(true);
        }}
      >
        退出项目
      </Button>
      {confirming ? (
        <ConfirmBar
          message={CONFIRM_LEAVE_PROJECT}
          pending={action.pending}
          onConfirm={() => void handleConfirm()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
      <WriteErrorNotice error={action.error} />
    </div>
  );
}
