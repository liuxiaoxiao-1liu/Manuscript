"use client";

import { Suspense } from "react";
import { AsyncState } from "../shared/ui/async-state";
import { AuthPage } from "../features/auth/auth-page";
import { RegisterForm } from "../features/auth/register-form";

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <AuthPage mode="register" title="注册" description="创建账号，填写基本信息，开始协作。">
          <AsyncState state="loading" />
        </AuthPage>
      }
    >
      <RegisterForm />
    </Suspense>
  );
}
