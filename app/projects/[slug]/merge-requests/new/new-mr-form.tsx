"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { handleWriteFailure } from "../../../../features/write/decision";
import { createMrRequest } from "../../../../features/write/requests";
import { useWriteAction } from "../../../../features/write/use-write-action";
import { validateCreateMrBranch } from "../../../../features/write/validation";
import {
  FieldLabel,
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../../features/write/write-ui";
import type { BranchListItem, CreateMrResult } from "../../../../shared/api/types";
import { buildLoginHref } from "../../../_lib/page-auth";

interface NewMrSubmitDeps {
  readonly slug: string;
  readonly branchId: string;
  readonly router: ReturnType<typeof useRouter>;
  readonly action: ReturnType<typeof useWriteAction<CreateMrResult>>;
  readonly setBranchError: (error: string | undefined) => void;
  readonly setLocked: (locked: boolean) => void;
  readonly setNotice: (notice: string | null) => void;
}

async function submitNewMr(deps: NewMrSubmitDeps): Promise<void> {
  const error = validateCreateMrBranch(deps.branchId);
  deps.setBranchError(error);
  if (error !== undefined) return;
  const result = await deps.action.run(
    "create-mr",
    createMrRequest({ slug: deps.slug, branchId: deps.branchId }),
  );
  if (!result.ok) {
    handleWriteFailure(result.decision, {
      onLogin: () =>
        deps.router.push(
          buildLoginHref(`/projects/${encodeURIComponent(deps.slug)}/merge-requests/new`),
        ),
      onNotFound: () => notFound(),
      onReadOnly: () => deps.setLocked(true),
    });
    return;
  }
  deps.setNotice("提交后将生成第 1 轮评审。");
  // 以响应里的 mr_id 为准跳转（03 §5.4）。
  deps.router.push(
    `/projects/${encodeURIComponent(deps.slug)}/mrs/${encodeURIComponent(result.data.mr_id)}`,
  );
}

function NewMrBranchSelect({
  branches,
  branchId,
  branchError,
  pending,
  onBranchChange,
}: {
  readonly branches: readonly BranchListItem[];
  readonly branchId: string;
  readonly branchError: string | undefined;
  readonly pending: boolean;
  readonly onBranchChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-xs">
      <FieldLabel htmlFor="new-mr-branch">来源分支</FieldLabel>
      <select
        id="new-mr-branch"
        className={WRITE_INPUT_CLASSES}
        value={branchId}
        disabled={pending}
        aria-invalid={branchError === undefined ? undefined : true}
        aria-describedby={branchError === undefined ? undefined : "new-mr-branch-error"}
        onChange={(event) => onBranchChange(event.target.value)}
      >
        <option value="">请选择来源分支</option>
        {branches.map((branch) => (
          <option key={branch.branch_id} value={branch.branch_id}>
            {branch.name}
          </option>
        ))}
      </select>
      {branchError === undefined ? null : (
        <p id="new-mr-branch-error" role="alert" className="text-body-sm text-secondary">
          {branchError}
        </p>
      )}
      <p className="text-body-sm text-on-surface-variant">目标分支：main（主干）</p>
    </div>
  );
}

function NewMrFormBody({
  branches,
  branchId,
  branchError,
  pending,
  actionError,
  notice,
  onBranchChange,
  onSubmit,
}: {
  readonly branches: readonly BranchListItem[];
  readonly branchId: string;
  readonly branchError: string | undefined;
  readonly pending: boolean;
  readonly actionError: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
  readonly onBranchChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="flex flex-col gap-md" onSubmit={onSubmit} noValidate>
      <p className="text-body-sm text-on-surface-variant">
        作者仅可为自己的分支发起合并请求；指派审稿人由主编在合并请求详情中执行。
      </p>
      <NewMrBranchSelect
        branches={branches}
        branchId={branchId}
        branchError={branchError}
        pending={pending}
        onBranchChange={onBranchChange}
      />
      <WriteErrorNotice error={actionError} />
      <StatusMessage message={notice} />
      <FormActions
        pending={pending}
        submitLabel="提交评审"
        pendingLabel="提交中…"
        disabled={pending}
      />
    </form>
  );
}

function NewMrFormFallback({
  slug,
  branches,
  disabled,
  error,
}: {
  readonly slug: string;
  readonly branches: readonly BranchListItem[];
  readonly disabled: boolean;
  readonly error: Parameters<typeof WriteErrorNotice>[0]["error"];
}) {
  if (disabled) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>
        <WriteErrorNotice error={error} />
      </div>
    );
  }
  if (branches.length === 0) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>暂无可选分支，请先创建并提交分支内容</ReadOnlyNotice>
        <p className="text-body-sm text-on-surface-variant">
          <Link
            href={`/projects/${encodeURIComponent(slug)}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            返回项目概览
          </Link>
        </p>
        <WriteErrorNotice error={error} />
      </div>
    );
  }
  return null;
}

export function NewMrForm({
  slug,
  branches,
  readOnly,
}: {
  readonly slug: string;
  readonly branches: readonly BranchListItem[];
  readonly readOnly: boolean;
}) {
  const router = useRouter();
  const action = useWriteAction<CreateMrResult>();
  const [branchId, setBranchId] = useState("");
  const [branchError, setBranchError] = useState<string | undefined>(undefined);
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const disabled = readOnly || locked;
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending || disabled) return;
    setNotice(null);
    await submitNewMr({
      slug,
      branchId,
      router,
      action,
      setBranchError,
      setLocked,
      setNotice,
    });
  };
  if (disabled || branches.length === 0) {
    return (
      <NewMrFormFallback slug={slug} branches={branches} disabled={disabled} error={action.error} />
    );
  }
  return (
    <NewMrFormBody
      branches={branches}
      branchId={branchId}
      branchError={branchError}
      pending={action.pending}
      actionError={action.error}
      notice={notice}
      onBranchChange={setBranchId}
      onSubmit={(event) => void submit(event)}
    />
  );
}
