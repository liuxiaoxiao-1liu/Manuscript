"use client";

import { Suspense } from "react";
import { AsyncState } from "../shared/ui/async-state";
import { AuthPage } from "../features/auth/auth-page";
import { LoginForm } from "../features/auth/login-form";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthPage
          mode="login"
          title="登录"
          description="欢迎回来 · 登录后继续处理你的项目与审稿任务。"
        >
          <AsyncState state="loading" />
        </AuthPage>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
