"use client";

import { Suspense } from "react";
import { AsyncState } from "../shared/ui/async-state";
import { AuthPage } from "../features/auth/auth-page";
import { LoginForm } from "../features/auth/login-form";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthPage title="登录" description="登录后可查看你参与的项目与通知">
          <AsyncState state="loading" />
        </AuthPage>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
