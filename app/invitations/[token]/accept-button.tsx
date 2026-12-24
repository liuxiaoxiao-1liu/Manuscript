"use client";

import { useFormStatus } from "react-dom";

import { Button } from "../../shared/ui/button";

/** 邀请兑换提交按钮：提交中禁用并展示反馈，防止双击重放一次性令牌。 */
export function AcceptInvitationButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="primary" size="sm" disabled={pending}>
      {pending ? "兑换中…" : "接受邀请"}
    </Button>
  );
}
