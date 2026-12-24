"use client";

import { notFound, useRouter } from "next/navigation";
import { useState } from "react";

import { CONFIRM_LEAVE_PROJECT } from "../../features/write/confirm";
import { handleWriteFailure } from "../../features/write/decision";
import { leaveProjectRequest } from "../../features/write/requests";
import { useWriteAction } from "../../features/write/use-write-action";
import { ConfirmBar, ReadOnlyNotice, WriteErrorNotice } from "../../features/write/write-ui";
import { Button } from "../../shared/ui/button";
import { buildLoginHref } from "../_lib/page-auth";

function LeaveProjectSection({
  pending,
  error,
  confirming,
  onOpen,
  onConfirm,
  onCancel,
}: {
  readonly pending: boolean;
  readonly error: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly confirming: boolean;
  readonly onOpen: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div className="space-y-sm">
      <Button variant="danger" size="sm" disabled={pending} onClick={onOpen}>
        退出项目
      </Button>
      {confirming ? (
        <ConfirmBar
          message={CONFIRM_LEAVE_PROJECT}
          pending={pending}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      ) : null}
      <WriteErrorNotice error={error} />
    </div>
  );
}

function LeaveReadOnly({
  error,
}: {
  readonly error: Parameters<typeof WriteErrorNotice>[0]["error"];
}) {
  return (
    <div className="space-y-sm">
      <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>
      <WriteErrorNotice error={error} />
    </div>
  );
}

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
      if (result.decision !== null) setConfirming(false);
      handleWriteFailure(result.decision, {
        onLogin: () => router.push(buildLoginHref(currentPath)),
        onNotFound: () => notFound(),
        onReadOnly: () => setLocked(true),
      });
      return;
    }
    setConfirming(false);
    router.push("/my-projects");
  };
  if (disabled) {
    return <LeaveReadOnly error={action.error} />;
  }
  return (
    <LeaveProjectSection
      pending={action.pending}
      error={action.error}
      confirming={confirming}
      onOpen={() => {
        action.clearError();
        setConfirming(true);
      }}
      onConfirm={() => void handleConfirm()}
      onCancel={() => setConfirming(false)}
    />
  );
}
