"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { TextField } from "../../../features/auth/fields";
import { handleWriteFailure } from "../../../features/write/decision";
import { updateProjectRequest } from "../../../features/write/requests";
import { useWriteAction } from "../../../features/write/use-write-action";
import {
  hasUpdateProjectErrors,
  MAX_PROJECT_INTRO_LENGTH,
  validateUpdateProject,
  type UpdateProjectFieldErrors,
} from "../../../features/write/validation";
import {
  FieldLabel,
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../features/write/write-ui";
import type { ProjectOverview } from "../../../shared/api/types";
import { buildLoginHref } from "../../_lib/page-auth";

interface SettingsSubmitDeps {
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly router: ReturnType<typeof useRouter>;
  readonly action: ReturnType<typeof useWriteAction<ProjectOverview>>;
  readonly setErrors: (errors: UpdateProjectFieldErrors) => void;
  readonly setLocked: (locked: boolean) => void;
  readonly setName: (name: string) => void;
  readonly setIntro: (intro: string) => void;
  readonly setNotice: (notice: string | null) => void;
}

async function submitSettings(deps: SettingsSubmitDeps): Promise<void> {
  const fieldErrors = validateUpdateProject({ name: deps.name, intro: deps.intro });
  deps.setErrors(fieldErrors);
  if (hasUpdateProjectErrors(fieldErrors)) return;
  const introValue = deps.intro.trim().length === 0 ? null : deps.intro;
  const result = await deps.action.run(
    "update-project",
    updateProjectRequest({ slug: deps.slug, name: deps.name.trim(), intro: introValue }),
  );
  if (!result.ok) {
    handleWriteFailure(result.decision, {
      onLogin: () =>
        deps.router.push(buildLoginHref(`/projects/${encodeURIComponent(deps.slug)}/settings`)),
      onNotFound: () => notFound(),
      onReadOnly: () => deps.setLocked(true),
    });
    return;
  }
  deps.setName(result.data.name);
  deps.setIntro(result.data.intro ?? "");
  deps.setNotice("项目信息已保存。");
  // 以响应 ProjectOverview 为准刷新展示（03 §5.4）。
  deps.router.refresh();
}

function SettingsBasicFields({
  slug,
  name,
  nameError,
  pending,
  onNameChange,
}: {
  readonly slug: string;
  readonly name: string;
  readonly nameError: string | undefined;
  readonly pending: boolean;
  readonly onNameChange: (value: string) => void;
}) {
  return (
    <>
      <TextField
        id="settings-name"
        label="项目名称"
        value={name}
        error={nameError}
        disabled={pending}
        autoComplete="off"
        onChange={(event) => onNameChange(event.target.value)}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor="settings-slug">项目 slug</FieldLabel>
          <span className="rounded-[8px] border border-outline-variant bg-white/[0.05] px-2 py-[2px] text-[11px] font-semibold text-on-surface-variant">
            不可修改
          </span>
        </div>
        <input id="settings-slug" className={WRITE_INPUT_CLASSES} value={slug} readOnly disabled />
        <p className="text-body-sm text-on-surface-variant">不可修改</p>
      </div>
    </>
  );
}

function SettingsIntroField({
  intro,
  error,
  pending,
  onChange,
}: {
  readonly intro: string;
  readonly error: string | undefined;
  readonly pending: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor="settings-intro">项目简介</FieldLabel>
      <textarea
        id="settings-intro"
        className={WRITE_INPUT_CLASSES}
        rows={4}
        value={intro}
        disabled={pending}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? "settings-intro-hint" : "settings-intro-error"}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id="settings-intro-hint" className="text-body-sm text-on-surface-variant">
        {intro.length} / {MAX_PROJECT_INTRO_LENGTH}
      </p>
      {error === undefined ? null : (
        <p id="settings-intro-error" role="alert" className="text-body-sm text-secondary">
          {error}
        </p>
      )}
    </div>
  );
}

function SettingsFeedback({
  pending,
  actionError,
  notice,
  onCancel,
}: {
  readonly pending: boolean;
  readonly actionError: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
  readonly onCancel: () => void;
}) {
  return (
    <>
      <WriteErrorNotice error={actionError} />
      <StatusMessage message={notice} />
      <FormActions
        pending={pending}
        submitLabel="保存更改"
        pendingLabel="保存中…"
        disabled={pending}
        onCancel={onCancel}
      />
    </>
  );
}

function SettingsFormBody({
  slug,
  name,
  intro,
  errors,
  pending,
  actionError,
  notice,
  onNameChange,
  onIntroChange,
  onSubmit,
  onCancel,
}: {
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly errors: UpdateProjectFieldErrors;
  readonly pending: boolean;
  readonly actionError: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
  readonly onNameChange: (value: string) => void;
  readonly onIntroChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onCancel: () => void;
}) {
  return (
    <form className="flex flex-col gap-md" onSubmit={onSubmit} noValidate>
      <SettingsBasicFields
        slug={slug}
        name={name}
        nameError={errors.name}
        pending={pending}
        onNameChange={onNameChange}
      />
      <SettingsIntroField
        intro={intro}
        error={errors.intro}
        pending={pending}
        onChange={onIntroChange}
      />
      <SettingsFeedback
        pending={pending}
        actionError={actionError}
        notice={notice}
        onCancel={onCancel}
      />
    </form>
  );
}

function SettingsUnavailable({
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

function useProjectSettingsForm(
  slug: string,
  initialName: string,
  initialIntro: string | null,
  readOnly: boolean,
) {
  const router = useRouter();
  const action = useWriteAction<ProjectOverview>();
  const [name, setName] = useState(initialName);
  const [intro, setIntro] = useState(initialIntro ?? "");
  const [errors, setErrors] = useState<UpdateProjectFieldErrors>({});
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const disabled = readOnly || locked;
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending) return;
    setNotice(null);
    await submitSettings({
      slug,
      name,
      intro,
      router,
      action,
      setErrors,
      setLocked,
      setName,
      setIntro,
      setNotice,
    });
  };
  return {
    action,
    name,
    intro,
    errors,
    notice,
    disabled,
    setName,
    setIntro,
    setErrors,
    setNotice,
    submit,
  };
}

export function ProjectSettingsForm({
  slug,
  initialName,
  initialIntro,
  readOnly,
}: {
  readonly slug: string;
  readonly initialName: string;
  readonly initialIntro: string | null;
  readonly readOnly: boolean;
}) {
  const form = useProjectSettingsForm(slug, initialName, initialIntro, readOnly);
  if (form.disabled) {
    return <SettingsUnavailable error={form.action.error} />;
  }
  return (
    <SettingsFormBody
      slug={slug}
      name={form.name}
      intro={form.intro}
      errors={form.errors}
      pending={form.action.pending}
      actionError={form.action.error}
      notice={form.notice}
      onNameChange={form.setName}
      onIntroChange={form.setIntro}
      onSubmit={(event) => void form.submit(event)}
      onCancel={() => {
        form.setName(initialName);
        form.setIntro(initialIntro ?? "");
        form.setErrors({});
        form.setNotice(null);
        form.action.clearError();
      }}
    />
  );
}
