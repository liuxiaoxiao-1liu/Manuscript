"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { TextField } from "../../../features/auth/fields";
import { handleWriteFailure } from "../../../features/write/decision";
import { branchPath, createBranchRequest, projectPath } from "../../../features/write/requests";
import { useWriteAction } from "../../../features/write/use-write-action";
import {
  MAX_BRANCH_NAME_LENGTH,
  hasCreateBranchErrors,
  validateCreateBranch,
  type CreateBranchFieldErrors,
} from "../../../features/write/validation";
import {
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
} from "../../../features/write/write-ui";
import type { CreateBranchResult } from "../../../shared/api/types";
import { buildLoginHref } from "../../_lib/page-auth";

function NewBranchFields({
  name,
  errors,
  pending,
  error,
  notice,
  onNameChange,
  onSubmit,
}: {
  readonly name: string;
  readonly errors: CreateBranchFieldErrors;
  readonly pending: boolean;
  readonly error: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
  readonly onNameChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="flex flex-col gap-sm" onSubmit={onSubmit} noValidate>
      <p className="text-body-sm text-on-surface-variant">
        分支名称需为 1–{MAX_BRANCH_NAME_LENGTH} 个字符，且不得包含控制字符。
      </p>
      <TextField
        id="branch-name"
        label="分支名称"
        value={name}
        error={errors.name}
        disabled={pending}
        placeholder="例如 第一章修订"
        autoComplete="off"
        onChange={(event) => onNameChange(event.target.value)}
      />
      <WriteErrorNotice error={error} />
      <StatusMessage message={notice} />
      <FormActions
        pending={pending}
        submitLabel="新建分支"
        pendingLabel="创建中…"
        disabled={pending}
      />
    </form>
  );
}

interface NewBranchSubmitDeps {
  readonly slug: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly router: ReturnType<typeof useRouter>;
  readonly action: ReturnType<typeof useWriteAction<CreateBranchResult>>;
  readonly setErrors: (errors: CreateBranchFieldErrors) => void;
  readonly setLocked: (locked: boolean) => void;
  readonly setNotice: (notice: string | null) => void;
}

async function submitNewBranch(deps: NewBranchSubmitDeps): Promise<void> {
  const fieldErrors = validateCreateBranch({ name: deps.name });
  deps.setErrors(fieldErrors);
  if (hasCreateBranchErrors(fieldErrors)) return;
  const result = await deps.action.run(
    "create-branch",
    createBranchRequest({ slug: deps.slug, name: deps.name.trim() }),
  );
  if (!result.ok) {
    handleWriteFailure(result.decision, {
      onLogin: () => deps.router.push(buildLoginHref(projectPath(deps.slug))),
      onNotFound: () => notFound(),
      onReadOnly: () => deps.setLocked(true),
    });
    return;
  }
  deps.setNotice("分支已创建，正在进入分支页…");
  // 以响应里的 branch_id 为准跳转，不根据当前角色推断所有者或可写状态（03-frontend §5.1）。
  deps.router.push(branchPath(deps.slug, result.data.branch_id));
}

export function NewBranchForm({
  slug,
  readOnly,
}: {
  readonly slug: string;
  readonly readOnly: boolean;
}) {
  const router = useRouter();
  const action = useWriteAction<CreateBranchResult>();
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<CreateBranchFieldErrors>({});
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const disabled = readOnly || locked;
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending || disabled) return;
    setNotice(null);
    await submitNewBranch({
      slug,
      name,
      disabled,
      pending: action.pending,
      router,
      action,
      setErrors,
      setLocked,
      setNotice,
    });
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
    <NewBranchFields
      name={name}
      errors={errors}
      pending={action.pending}
      error={action.error}
      notice={notice}
      onNameChange={setName}
      onSubmit={(event) => void submit(event)}
    />
  );
}
