"use client";

import { Suspense } from "react";
import { AsyncState } from "../shared/ui/async-state";
import { AuthPage } from "../features/auth/auth-page";
import { RegisterForm } from "../features/auth/register-form";

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <AuthPage title="注册" description="注册后即可创建项目与提交合并请求">
          <AsyncState state="loading" />
        </AuthPage>
      }
    >
      <RegisterForm />
    </Suspense>
  );
}
