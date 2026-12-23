"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { INVITE_ROLE, type InviteRole } from "@contracts/enums";

import { TextField } from "../../../features/auth/fields";
import { roleLabel } from "../../../features/contracts/values";
import { Chip, EmptyBlock } from "../../../features/ui/blocks";
import {
  CONFIRM_REMOVE_MEMBER,
  CONFIRM_REVOKE_INVITATION,
  CONFIRM_TRANSFER_OWNERSHIP,
} from "../../../features/write/confirm";
import type { WriteErrorDecision } from "../../../features/write/error-routing";
import { toSentInvitationRowViews } from "../../../features/write/invitation-list";
import {
  createInvitationTokenHolder,
  type InvitationTokenHolder,
} from "../../../features/write/invitation-token";
import {
  createInvitationRequest,
  removeMemberRequest,
  revokeInvitationRequest,
  transferOwnershipRequest,
} from "../../../features/write/requests";
import { useWriteAction } from "../../../features/write/use-write-action";
import {
  hasInvitationErrors,
  MAX_INVITATION_EXPIRES_HOURS,
  parseInviteRole,
  validateInvitation,
  type InvitationFieldErrors,
} from "../../../features/write/validation";
import {
  ConfirmBar,
  FieldLabel,
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../features/write/write-ui";
import type { ApiError } from "../../../shared/api/client";
import type {
  CreateInvitationResult,
  MemberSummary,
  SentInvitation,
} from "../../../shared/api/types";
import { Button } from "../../../shared/ui/button";
import { Card } from "../../../shared/ui/card";
import { ErrorNotice } from "../../../shared/ui/error-notice";
import { buildLoginHref } from "../../_lib/page-auth";

type ConfirmTarget =
  | { readonly kind: "remove"; readonly userId: string; readonly message: string }
  | { readonly kind: "transfer"; readonly userId: string; readonly message: string }
  | { readonly kind: "revoke"; readonly invitationId: string; readonly message: string };

const IDENTITY_EMAIL = "email";

export function MembersManager({
  slug,
  members,
  canManage,
  readOnly,
  sentInvitations,
  sentInvitationsTotal,
  sentInvitationsError,
  sentInvitationsNextHref,
}: {
  readonly slug: string;
  readonly members: readonly MemberSummary[];
  readonly canManage: boolean;
  readonly readOnly: boolean;
  readonly sentInvitations: readonly SentInvitation[];
  readonly sentInvitationsTotal: number;
  readonly sentInvitationsError: ApiError | null;
  readonly sentInvitationsNextHref: string | null;
}) {
  const router = useRouter();
  const memberAction = useWriteAction<unknown>();
  const inviteAction = useWriteAction<CreateInvitationResult>();
  const [tokenHolder] = useState<InvitationTokenHolder>(() => createInvitationTokenHolder());
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [locked, setLocked] = useState(false);
  const [memberNotice, setMemberNotice] = useState<string | null>(null);

  const [role, setRole] = useState<InviteRole>(INVITE_ROLE[0]);
  const [inviteeEmail, setInviteeEmail] = useState("");
  const [expiresInHours, setExpiresInHours] = useState("24");
  const [inviteErrors, setInviteErrors] = useState<InvitationFieldErrors>({});
  const [displayedToken, setDisplayedToken] = useState<string | null>(null);
  const [createdInvitationId, setCreatedInvitationId] = useState<string | null>(null);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [sentNotice, setSentNotice] = useState<string | null>(null);

  const sentRows = toSentInvitationRowViews(sentInvitations);

  const disabled = readOnly || locked;
  const busy = memberAction.pending || inviteAction.pending;
  const currentPath = `/projects/${encodeURIComponent(slug)}/members`;

  const handleDecision = (decision: WriteErrorDecision): void => {
    if (decision.kind === "login") {
      router.push(buildLoginHref(currentPath));
    } else if (decision.kind === "notFound") {
      notFound();
    } else if (decision.kind === "readOnly") {
      setLocked(true);
    }
  };

  const clearActionErrors = (): void => {
    memberAction.clearError();
    inviteAction.clearError();
  };

  const runMemberRequest = async (key: string, request: ReturnType<typeof removeMemberRequest>) => {
    const result = await memberAction.run(key, request);
    if (!result.ok) {
      if (result.decision === null) return false;
      setConfirmTarget(null);
      handleDecision(result.decision);
      return false;
    }
    setConfirmTarget(null);
    return true;
  };

  const handleConfirm = async (): Promise<void> => {
    if (confirmTarget === null || busy || disabled) return;
    setMemberNotice(null);
    if (confirmTarget.kind === "remove") {
      const ok = await runMemberRequest(
        `remove-member:${confirmTarget.userId}`,
        removeMemberRequest({ slug, userId: confirmTarget.userId }),
      );
      if (ok) {
        setMemberNotice("成员已移除。");
        router.refresh();
      }
      return;
    }
    if (confirmTarget.kind === "transfer") {
      const ok = await runMemberRequest(
        `transfer-ownership:${confirmTarget.userId}`,
        transferOwnershipRequest({ slug, targetUserId: confirmTarget.userId }),
      );
      if (ok) {
        setMemberNotice("所有权已交接。");
        router.refresh();
      }
      return;
    }
    const ok = await runMemberRequest(
      `revoke-invitation:${confirmTarget.invitationId}`,
      revokeInvitationRequest({ slug, invitationId: confirmTarget.invitationId }),
    );
    if (ok) {
      setSentNotice("邀请已撤销。");
      router.refresh();
    }
  };

  const submitInvitation = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || disabled) return;
    setInviteNotice(null);
    const fieldErrors = validateInvitation({ role, inviteeEmail, expiresInHours });
    setInviteErrors(fieldErrors);
    if (hasInvitationErrors(fieldErrors)) return;

    const result = await inviteAction.run(
      "create-invitation",
      createInvitationRequest({
        slug,
        role,
        identityType: IDENTITY_EMAIL,
        normalizedValue: inviteeEmail.trim(),
        expiresInHours: Number(expiresInHours.trim()),
      }),
    );
    if (!result.ok) {
      if (result.decision === null) return;
      handleDecision(result.decision);
      return;
    }
    const token = result.data.token;
    if (token === null) {
      tokenHolder.clear();
      setDisplayedToken(null);
      setInviteNotice("邀请已创建，但本次响应未返回明文令牌。");
    } else {
      // 明文令牌只放在当前页面内存里，提示仅显示一次（02 §7、03 §11、07 §14）。
      tokenHolder.set(token);
      setDisplayedToken(tokenHolder.get());
      setInviteNotice("邀请已创建，令牌仅显示一次，请立即复制保存。");
    }
    setCreatedInvitationId(result.data.invitation_id);
    setInviteeEmail("");
    router.refresh();
  };

  const hideToken = (): void => {
    tokenHolder.clear();
    setDisplayedToken(null);
    setCreatedInvitationId(null);
    setInviteNotice(null);
  };

  return (
    <div className="space-y-lg">
      {disabled ? <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice> : null}

      <Card title="成员">
        {members.length === 0 ? (
          <EmptyBlock message="暂未添加成员" />
        ) : (
          <ul className="space-y-sm">
            {members.map((member) => (
              <li
                key={member.user_id}
                className="flex flex-wrap items-center justify-between gap-sm rounded border border-outline-variant p-sm"
              >
                <span className="text-on-surface">{member.user_id}</span>
                <div className="flex flex-wrap gap-sm">
                  {member.roles.map((memberRole) => (
                    <span key={memberRole} className="text-body-sm text-on-surface-variant">
                      {roleLabel(memberRole)}
                    </span>
                  ))}
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-sm">
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy || disabled}
                      onClick={() => {
                        clearActionErrors();
                        setConfirmTarget({
                          kind: "remove",
                          userId: member.user_id,
                          message: CONFIRM_REMOVE_MEMBER,
                        });
                      }}
                    >
                      移除成员
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || disabled}
                      onClick={() => {
                        clearActionErrors();
                        setConfirmTarget({
                          kind: "transfer",
                          userId: member.user_id,
                          message: CONFIRM_TRANSFER_OWNERSHIP,
                        });
                      }}
                    >
                      交接所有权
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <StatusMessage message={memberNotice} className="mt-sm" />
      </Card>

      {canManage ? (
        <>
          <Card title="创建邀请">
            <form className="flex flex-col gap-md" onSubmit={submitInvitation} noValidate>
              <p className="text-body-sm text-on-surface-variant">
                邀请仅支持邮箱身份，角色只能是作者或审稿人；有效期 1–
                {MAX_INVITATION_EXPIRES_HOURS} 小时。创建成功后明文令牌只显示一次。
              </p>
              <div className="flex flex-col gap-xs">
                <FieldLabel htmlFor="invitation-role">邀请角色</FieldLabel>
                <select
                  id="invitation-role"
                  className={WRITE_INPUT_CLASSES}
                  value={role}
                  disabled={busy || disabled}
                  onChange={(event) => {
                    const nextRole = parseInviteRole(event.target.value);
                    if (nextRole !== null) setRole(nextRole);
                  }}
                >
                  {INVITE_ROLE.map((option) => (
                    <option key={option} value={option}>
                      {roleLabel(option)}
                    </option>
                  ))}
                </select>
              </div>
              <TextField
                id="invitation-email"
                label="被邀请人邮箱"
                type="email"
                value={inviteeEmail}
                error={inviteErrors.inviteeEmail}
                disabled={busy || disabled}
                onChange={(event) => setInviteeEmail(event.target.value)}
              />
              <TextField
                id="invitation-expires"
                label="有效期（小时）"
                inputMode="numeric"
                value={expiresInHours}
                error={inviteErrors.expiresInHours}
                disabled={busy || disabled}
                onChange={(event) => setExpiresInHours(event.target.value)}
              />
              <FormActions
                pending={inviteAction.pending}
                submitLabel="创建邀请"
                pendingLabel="创建中…"
                disabled={busy || disabled}
              />
              <StatusMessage message={inviteNotice} />
              {displayedToken === null ? null : (
                <div className="space-y-sm rounded border border-primary p-md">
                  <p className="text-body-sm text-on-surface">
                    邀请令牌（仅显示一次，请立即复制保存；离开页面后无法再次查看）：
                  </p>
                  <code className="block break-all font-mono text-code-sm text-on-surface">
                    {displayedToken}
                  </code>
                  {createdInvitationId === null ? null : (
                    <p className="text-body-sm text-on-surface-variant">
                      邀请 ID：{createdInvitationId}
                    </p>
                  )}
                  <Button variant="secondary" size="sm" onClick={hideToken}>
                    我已保存，隐藏令牌
                  </Button>
                </div>
              )}
              <WriteErrorNotice error={inviteAction.error} />
            </form>
          </Card>

          <Card title="发出的待处理邀请">
            {sentInvitationsError === null ? (
              <div className="space-y-sm">
                <p className="text-body-sm text-on-surface-variant">
                  共 {sentInvitationsTotal} 条待处理邀请
                </p>
                {sentRows.length === 0 ? (
                  <EmptyBlock message="暂无待处理的邀请" />
                ) : (
                  <ul className="space-y-sm">
                    {sentRows.map((row) => (
                      <li
                        key={row.invitationId}
                        className="flex flex-wrap items-center justify-between gap-sm rounded border border-outline-variant p-sm"
                      >
                        <div className="space-y-xs">
                          <div className="flex flex-wrap items-center gap-sm">
                            <Chip>{row.roleText}</Chip>
                            <span className="text-body-md text-on-surface">{row.invitee}</span>
                          </div>
                          <p className="text-body-sm text-on-surface-variant">
                            创建时间（UTC）：{row.createdAt} · 过期时间（UTC）：{row.expiresAt}
                          </p>
                        </div>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={busy || disabled}
                          onClick={() => {
                            clearActionErrors();
                            setSentNotice(null);
                            setConfirmTarget({
                              kind: "revoke",
                              invitationId: row.invitationId,
                              message: CONFIRM_REVOKE_INVITATION,
                            });
                          }}
                        >
                          撤销
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <StatusMessage message={sentNotice} />
                {sentInvitationsNextHref === null ? null : (
                  <Link
                    href={sentInvitationsNextHref}
                    className="inline-block text-body-md text-primary underline-offset-4 hover:underline"
                  >
                    下一页
                  </Link>
                )}
              </div>
            ) : (
              <ErrorNotice
                code={sentInvitationsError.code}
                requestId={sentInvitationsError.requestId}
              />
            )}
          </Card>
        </>
      ) : null}

      <WriteErrorNotice error={memberAction.error} />

      {confirmTarget === null ? null : (
        <ConfirmBar
          message={confirmTarget.message}
          pending={busy}
          onConfirm={() => void handleConfirm()}
          onCancel={() => setConfirmTarget(null)}
        />
      )}
    </div>
  );
}
