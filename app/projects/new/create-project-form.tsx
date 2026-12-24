"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { TextField } from "../../features/auth/fields";
import { handleWriteFailure } from "../../features/write/decision";
import { createProjectRequest } from "../../features/write/requests";
import { useWriteAction } from "../../features/write/use-write-action";
import {
  hasCreateProjectErrors,
  MAX_PROJECT_INTRO_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_SLUG_LENGTH,
  validateCreateProject,
  type CreateProjectFieldErrors,
} from "../../features/write/validation";
import {
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../features/write/write-ui";
import type { CreateProjectResult } from "../../shared/api/types";
import { buildLoginHref } from "../_lib/page-auth";

const CURRENT_PATH = "/projects/new";

interface CreateProjectSubmitDeps {
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly router: ReturnType<typeof useRouter>;
  readonly action: ReturnType<typeof useWriteAction<CreateProjectResult>>;
  readonly setErrors: (errors: CreateProjectFieldErrors) => void;
  readonly setReadOnly: (readOnly: boolean) => void;
  readonly setNotice: (notice: string | null) => void;
}

async function submitCreateProject(deps: CreateProjectSubmitDeps): Promise<void> {
  const fieldErrors = validateCreateProject({
    slug: deps.slug,
    name: deps.name,
    intro: deps.intro,
  });
  deps.setErrors(fieldErrors);
  if (hasCreateProjectErrors(fieldErrors)) return;
  const introValue = deps.intro.trim().length === 0 ? undefined : deps.intro;
  const result = await deps.action.run(
    "create-project",
    createProjectRequest({ slug: deps.slug.trim(), name: deps.name, intro: introValue }),
  );
  if (!result.ok) {
    handleWriteFailure(result.decision, {
      onLogin: () => deps.router.push(buildLoginHref(CURRENT_PATH)),
      onNotFound: () => notFound(),
      onReadOnly: () => deps.setReadOnly(true),
    });
    return;
  }
  deps.setNotice("项目已创建，正在进入项目页…");
  // 以响应里的 slug 为准跳转，不在前端补造 role 或主干标识（03-frontend §5.1）。
  deps.router.push(`/projects/${encodeURIComponent(result.data.slug)}`);
}

function ProjectIntroField({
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
    <div className="flex flex-col gap-xs">
      <label htmlFor="project-intro" className="text-label-md text-on-surface-variant">
        项目简介（可选）
      </label>
      <textarea
        id="project-intro"
        className={WRITE_INPUT_CLASSES}
        rows={4}
        value={intro}
        disabled={pending}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : "project-intro-error"}
        onChange={(event) => onChange(event.target.value)}
      />
      {error === undefined ? null : (
        <p id="project-intro-error" className="text-body-sm text-secondary">
          {error}
        </p>
      )}
    </div>
  );
}

function ProjectBasicFields({
  slug,
  name,
  errors,
  pending,
  onSlugChange,
  onNameChange,
}: {
  readonly slug: string;
  readonly name: string;
  readonly errors: CreateProjectFieldErrors;
  readonly pending: boolean;
  readonly onSlugChange: (value: string) => void;
  readonly onNameChange: (value: string) => void;
}) {
  return (
    <>
      <TextField
        id="project-slug"
        label="项目标识（slug）"
        value={slug}
        error={errors.slug}
        disabled={pending}
        placeholder="例如 my-essays"
        autoComplete="off"
        onChange={(event) => onSlugChange(event.target.value)}
      />
      <TextField
        id="project-name"
        label="项目名称"
        value={name}
        error={errors.name}
        disabled={pending}
        onChange={(event) => onNameChange(event.target.value)}
      />
    </>
  );
}

function ProjectFormHint() {
  return (
    <p className="text-body-sm text-on-surface-variant">
      项目标识：{MAX_PROJECT_SLUG_LENGTH} 个字符以内，仅小写字母、数字与连字符，首尾不能是连字符。
      项目名称：{MAX_PROJECT_NAME_LENGTH} 个字符以内且不能全为空白。项目简介可留空，
      {MAX_PROJECT_INTRO_LENGTH} 个字符以内。
    </p>
  );
}

function CreateProjectFeedback({
  pending,
  actionError,
  notice,
}: {
  readonly pending: boolean;
  readonly actionError: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
}) {
  return (
    <>
      <WriteErrorNotice error={actionError} />
      <StatusMessage message={notice} />
      <FormActions
        pending={pending}
        submitLabel="创建项目"
        pendingLabel="创建中…"
        disabled={pending}
      />
    </>
  );
}

function CreateProjectFields({
  slug,
  name,
  intro,
  errors,
  pending,
  actionError,
  notice,
  onSlugChange,
  onNameChange,
  onIntroChange,
  onSubmit,
}: {
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly errors: CreateProjectFieldErrors;
  readonly pending: boolean;
  readonly actionError: Parameters<typeof WriteErrorNotice>[0]["error"];
  readonly notice: string | null;
  readonly onSlugChange: (value: string) => void;
  readonly onNameChange: (value: string) => void;
  readonly onIntroChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="flex flex-col gap-md" onSubmit={onSubmit} noValidate>
      <ProjectFormHint />
      <ProjectBasicFields
        slug={slug}
        name={name}
        errors={errors}
        pending={pending}
        onSlugChange={onSlugChange}
        onNameChange={onNameChange}
      />
      <ProjectIntroField
        intro={intro}
        error={errors.intro}
        pending={pending}
        onChange={onIntroChange}
      />
      <CreateProjectFeedback pending={pending} actionError={actionError} notice={notice} />
    </form>
  );
}

export function CreateProjectForm() {
  const router = useRouter();
  const action = useWriteAction<CreateProjectResult>();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [intro, setIntro] = useState("");
  const [errors, setErrors] = useState<CreateProjectFieldErrors>({});
  const [readOnly, setReadOnly] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending) return;
    setNotice(null);
    await submitCreateProject({
      slug,
      name,
      intro,
      router,
      action,
      setErrors,
      setReadOnly,
      setNotice,
    });
  };
  if (readOnly) {
    return <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>;
  }
  return (
    <CreateProjectFields
      slug={slug}
      name={name}
      intro={intro}
      errors={errors}
      pending={action.pending}
      actionError={action.error}
      notice={notice}
      onSlugChange={setSlug}
      onNameChange={setName}
      onIntroChange={setIntro}
      onSubmit={(event) => void submit(event)}
    />
  );
}
