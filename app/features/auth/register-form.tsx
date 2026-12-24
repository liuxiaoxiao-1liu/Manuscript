"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { registerAccount } from "./api";
import { AuthPage } from "./auth-page";
import { TextField } from "./fields";
import { isRateLimited, registerErrorView, type FormErrorView } from "./form-error";
import { resolveNextPath } from "./next-path";
import { RATE_LIMIT_COOLDOWN_SECONDS, useCooldown } from "./use-cooldown";
import { hasFieldErrors, validateRegister, type FieldErrors } from "./validation";

interface RegisterFormState {
  email: string;
  password: string;
  displayName: string;
  errors: FieldErrors;
  formError: FormErrorView | null;
  submitting: boolean;
  remaining: number;
  nextPath: string;
  setEmail: (value: string) => void;
  setPassword: (value: string) => void;
  setDisplayName: (value: string) => void;
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

interface RegisterSubmitDeps {
  readonly email: string;
  readonly password: string;
  readonly displayName: string;
  readonly nextPath: string;
  readonly router: ReturnType<typeof useRouter>;
  readonly cooldown: ReturnType<typeof useCooldown>;
  readonly onErrors: (errors: FieldErrors) => void;
  readonly onFormError: (error: FormErrorView | null) => void;
  readonly onSubmitting: (submitting: boolean) => void;
}

async function submitRegister(deps: RegisterSubmitDeps): Promise<void> {
  const fieldErrors = validateRegister({
    email: deps.email,
    password: deps.password,
    display_name: deps.displayName,
  });
  deps.onErrors(fieldErrors);
  deps.onFormError(null);
  if (hasFieldErrors(fieldErrors)) return;
  deps.onSubmitting(true);
  try {
    await registerAccount({
      email: deps.email.trim(),
      password: deps.password,
      display_name: deps.displayName.trim(),
    });
    deps.router.replace(deps.nextPath);
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    deps.onFormError(registerErrorView(cause));
    if (isRateLimited(cause)) deps.cooldown.start();
  } finally {
    deps.onSubmitting(false);
  }
}

function useRegisterForm(): RegisterFormState {
  const router = useRouter();
  const nextPath = resolveNextPath(useSearchParams()?.get("next"));
  const cooldown = useCooldown(RATE_LIMIT_COOLDOWN_SECONDS);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<FormErrorView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || cooldown.active) return;
    await submitRegister({
      email,
      password,
      displayName,
      nextPath,
      router,
      cooldown,
      onErrors: setErrors,
      onFormError: setFormError,
      onSubmitting: setSubmitting,
    });
  };
  return {
    email,
    password,
    displayName,
    errors,
    formError,
    submitting,
    remaining: cooldown.remaining,
    nextPath,
    setEmail,
    setPassword,
    setDisplayName,
    submit,
  };
}

const submitLabel = (submitting: boolean, remaining: number): string => {
  if (submitting) return "注册中…";
  if (remaining > 0) return `请稍后再试（${remaining}s）`;
  return "注册";
};

function RegisterFields({ form }: { readonly form: RegisterFormState }) {
  return (
    <>
      <TextField
        id="register-email"
        label="邮箱"
        type="email"
        autoComplete="email"
        value={form.email}
        error={form.errors.email}
        disabled={form.submitting}
        onChange={(event) => form.setEmail(event.target.value)}
      />
      <TextField
        id="register-password"
        label="密码"
        type="password"
        autoComplete="new-password"
        hint="12 位以上"
        value={form.password}
        error={form.errors.password}
        disabled={form.submitting}
        onChange={(event) => form.setPassword(event.target.value)}
      />
      <TextField
        id="register-display-name"
        label="显示名称"
        type="text"
        autoComplete="nickname"
        value={form.displayName}
        error={form.errors.display_name}
        disabled={form.submitting}
        onChange={(event) => form.setDisplayName(event.target.value)}
      />
      {form.formError === null ? null : (
        <ErrorNotice
          code={form.formError.code}
          requestId={form.formError.requestId}
          message={form.formError.message}
        />
      )}
    </>
  );
}

export function RegisterForm() {
  const form = useRegisterForm();
  const disabled = form.submitting || form.remaining > 0;
  return (
    <AuthPage mode="register" title="注册" description="创建账号，填写基本信息，开始协作。">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.submit(event)}
        noValidate
      >
        <RegisterFields form={form} />
        <Button type="submit" variant="primary" className="mt-1 w-full" disabled={disabled}>
          {submitLabel(form.submitting, form.remaining)}
        </Button>
        <p className="text-center text-body-sm text-on-surface-variant">
          已有账号？
          <Link href="/login" className="ml-1 link-accent">
            登录
          </Link>
        </p>
        <p className="border-t border-line pt-4 text-[11px] leading-5 text-on-surface-subtle">
          注册后可通过邀请链接加入项目，或被邀请成为审稿人。你同意遵守项目协作规范与评审礼仪。
        </p>
      </form>
    </AuthPage>
  );
}
