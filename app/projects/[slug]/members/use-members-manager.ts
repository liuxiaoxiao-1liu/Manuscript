"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type Dispatch, type FormEvent, type SetStateAction } from "react";

import { INVITE_ROLE, type InviteRole } from "@contracts/enums";

import {
  CONFIRM_REMOVE_MEMBER,
  CONFIRM_REVOKE_INVITATION,
  CONFIRM_TRANSFER_OWNERSHIP,
} from "../../../features/write/confirm";
import type { WriteErrorDecision } from "../../../features/write/error-routing";
import {
  createInvitationTokenHolder,
  type InvitationTokenHolder,
} from "../../../features/write/invitation-token";
import {
  createInvitationRequest,
  removeMemberRequest,
  revokeInvitationRequest,
  transferOwnershipRequest,
  type WriteRequestSpec,
} from "../../../features/write/requests";
import { useWriteAction, type WriteActionState } from "../../../features/write/use-write-action";
import {
  hasInvitationErrors,
  validateInvitation,
  type InvitationFieldErrors,
} from "../../../features/write/validation";
import type { CreateInvitationResult } from "../../../shared/api/types";
import { buildLoginHref } from "../../_lib/page-auth";

type Router = ReturnType<typeof useRouter>;

export type ConfirmTarget =
  | { readonly kind: "remove"; readonly userId: string; readonly message: string }
  | { readonly kind: "transfer"; readonly userId: string; readonly message: string }
  | { readonly kind: "revoke"; readonly invitationId: string; readonly message: string };

const IDENTITY_EMAIL = "email";

export interface InviteFormState {
  readonly role: InviteRole;
  readonly setRole: Dispatch<SetStateAction<InviteRole>>;
  readonly inviteeEmail: string;
  readonly setInviteeEmail: Dispatch<SetStateAction<string>>;
  readonly expiresInHours: string;
  readonly setExpiresInHours: Dispatch<SetStateAction<string>>;
  readonly inviteErrors: InvitationFieldErrors;
  readonly setInviteErrors: Dispatch<SetStateAction<InvitationFieldErrors>>;
  readonly displayedToken: string | null;
  readonly setDisplayedToken: Dispatch<SetStateAction<string | null>>;
  readonly createdInvitationId: string | null;
  readonly setCreatedInvitationId: Dispatch<SetStateAction<string | null>>;
  readonly inviteNotice: string | null;
  readonly setInviteNotice: Dispatch<SetStateAction<string | null>>;
}

interface MembersCore {
  readonly memberAction: WriteActionState<unknown>;
  readonly inviteAction: WriteActionState<CreateInvitationResult>;
  readonly tokenHolder: InvitationTokenHolder;
  readonly confirmTarget: ConfirmTarget | null;
  readonly setConfirmTarget: Dispatch<SetStateAction<ConfirmTarget | null>>;
  readonly locked: boolean;
  readonly setLocked: Dispatch<SetStateAction<boolean>>;
  readonly memberNotice: string | null;
  readonly setMemberNotice: Dispatch<SetStateAction<string | null>>;
  readonly sentNotice: string | null;
  readonly setSentNotice: Dispatch<SetStateAction<string | null>>;
}

interface ManagerContext {
  readonly slug: string;
  readonly router: Router;
  readonly currentPath: string;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly core: MembersCore;
  readonly state: InviteFormState;
  readonly refresh: () => void;
}

interface ConfirmHandlers {
  readonly onConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onRemoveClick: (userId: string) => void;
  readonly onTransferClick: (userId: string) => void;
  readonly onRevokeClick: (invitationId: string) => void;
}

interface InvitationHandlers {
  readonly onInviteSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onHideToken: () => void;
}

export interface MembersManagerController extends ConfirmHandlers, InvitationHandlers {
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly confirmTarget: ConfirmTarget | null;
  readonly memberNotice: string | null;
  readonly sentNotice: string | null;
  readonly memberError: WriteErrorDecision | null;
  readonly invite: InviteFormState & {
    readonly pending: boolean;
    readonly error: WriteErrorDecision | null;
  };
}

function applyDecision(
  decision: WriteErrorDecision,
  router: Router,
  currentPath: string,
  setLocked: Dispatch<SetStateAction<boolean>>,
): void {
  if (decision.kind === "login") {
    router.push(buildLoginHref(currentPath));
  } else if (decision.kind === "notFound") {
    notFound();
  } else if (decision.kind === "readOnly") {
    setLocked(true);
  }
}

function buildConfirmRequest(
  slug: string,
  target: ConfirmTarget,
): { readonly key: string; readonly request: WriteRequestSpec } {
  if (target.kind === "remove") {
    return {
      key: `remove-member:${target.userId}`,
      request: removeMemberRequest({ slug, userId: target.userId }),
    };
  }
  if (target.kind === "transfer") {
    return {
      key: `transfer-ownership:${target.userId}`,
      request: transferOwnershipRequest({ slug, targetUserId: target.userId }),
    };
  }
  return {
    key: `revoke-invitation:${target.invitationId}`,
    request: revokeInvitationRequest({ slug, invitationId: target.invitationId }),
  };
}

interface ConfirmArgs {
  readonly slug: string;
  readonly target: ConfirmTarget;
  readonly memberAction: WriteActionState<unknown>;
  readonly router: Router;
  readonly currentPath: string;
  readonly setLocked: Dispatch<SetStateAction<boolean>>;
  readonly setConfirmTarget: Dispatch<SetStateAction<ConfirmTarget | null>>;
  readonly setMemberNotice: Dispatch<SetStateAction<string | null>>;
  readonly setSentNotice: Dispatch<SetStateAction<string | null>>;
  readonly refresh: () => void;
}

async function executeConfirm(args: ConfirmArgs): Promise<void> {
  const { key, request } = buildConfirmRequest(args.slug, args.target);
  const result = await args.memberAction.run(key, request);
  if (!result.ok) {
    if (result.decision === null) return;
    args.setConfirmTarget(null);
    applyDecision(result.decision, args.router, args.currentPath, args.setLocked);
    return;
  }
  args.setConfirmTarget(null);
  if (args.target.kind === "revoke") {
    args.setSentNotice("邀请已撤销。");
  } else {
    args.setMemberNotice(args.target.kind === "remove" ? "成员已移除。" : "所有权已交接。");
  }
  args.refresh();
}

function applyInvitationCreated(args: {
  readonly data: CreateInvitationResult;
  readonly tokenHolder: InvitationTokenHolder;
  readonly state: InviteFormState;
}): void {
  const token = args.data.token;
  if (token === null) {
    args.tokenHolder.clear();
    args.state.setDisplayedToken(null);
    args.state.setInviteNotice("邀请已创建，但本次响应未返回明文令牌。");
  } else {
    // 明文令牌只放在当前页面内存里，提示仅显示一次（02 §7、03 §11、07 §14）。
    args.tokenHolder.set(token);
    args.state.setDisplayedToken(args.tokenHolder.get());
    args.state.setInviteNotice("邀请已创建，令牌仅显示一次，请立即复制保存。");
  }
  args.state.setCreatedInvitationId(args.data.invitation_id);
}

interface InvitationSubmitArgs {
  readonly slug: string;
  readonly state: InviteFormState;
  readonly inviteAction: WriteActionState<CreateInvitationResult>;
  readonly tokenHolder: InvitationTokenHolder;
  readonly router: Router;
  readonly currentPath: string;
  readonly setLocked: Dispatch<SetStateAction<boolean>>;
  readonly refresh: () => void;
}

async function submitInvitationRequest(args: InvitationSubmitArgs): Promise<void> {
  const fieldErrors = validateInvitation({
    role: args.state.role,
    inviteeEmail: args.state.inviteeEmail,
    expiresInHours: args.state.expiresInHours,
  });
  args.state.setInviteErrors(fieldErrors);
  if (hasInvitationErrors(fieldErrors)) return;

  const result = await args.inviteAction.run(
    "create-invitation",
    createInvitationRequest({
      slug: args.slug,
      role: args.state.role,
      identityType: IDENTITY_EMAIL,
      normalizedValue: args.state.inviteeEmail.trim(),
      expiresInHours: Number(args.state.expiresInHours.trim()),
    }),
  );
  if (!result.ok) {
    if (result.decision !== null) {
      applyDecision(result.decision, args.router, args.currentPath, args.setLocked);
    }
    return;
  }
  applyInvitationCreated({ data: result.data, tokenHolder: args.tokenHolder, state: args.state });
  args.state.setInviteeEmail("");
  args.refresh();
}

function useMembersCore(): MembersCore {
  const memberAction = useWriteAction<unknown>();
  const inviteAction = useWriteAction<CreateInvitationResult>();
  const [tokenHolder] = useState<InvitationTokenHolder>(() => createInvitationTokenHolder());
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [locked, setLocked] = useState(false);
  const [memberNotice, setMemberNotice] = useState<string | null>(null);
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  return {
    memberAction,
    inviteAction,
    tokenHolder,
    confirmTarget,
    setConfirmTarget,
    locked,
    setLocked,
    memberNotice,
    setMemberNotice,
    sentNotice,
    setSentNotice,
  };
}

function useInviteState(): InviteFormState {
  const [role, setRole] = useState<InviteRole>(INVITE_ROLE[0]);
  const [inviteeEmail, setInviteeEmail] = useState("");
  const [expiresInHours, setExpiresInHours] = useState("24");
  const [inviteErrors, setInviteErrors] = useState<InvitationFieldErrors>({});
  const [displayedToken, setDisplayedToken] = useState<string | null>(null);
  const [createdInvitationId, setCreatedInvitationId] = useState<string | null>(null);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  return {
    role,
    setRole,
    inviteeEmail,
    setInviteeEmail,
    expiresInHours,
    setExpiresInHours,
    inviteErrors,
    setInviteErrors,
    displayedToken,
    setDisplayedToken,
    createdInvitationId,
    setCreatedInvitationId,
    inviteNotice,
    setInviteNotice,
  };
}

function beginConfirm(ctx: ManagerContext, target: ConfirmTarget): void {
  ctx.core.memberAction.clearError();
  ctx.core.inviteAction.clearError();
  ctx.core.setConfirmTarget(target);
}

function createConfirmHandlers(ctx: ManagerContext): ConfirmHandlers {
  const onRemoveClick = (userId: string): void =>
    beginConfirm(ctx, { kind: "remove", userId, message: CONFIRM_REMOVE_MEMBER });
  const onTransferClick = (userId: string): void =>
    beginConfirm(ctx, { kind: "transfer", userId, message: CONFIRM_TRANSFER_OWNERSHIP });
  const onRevokeClick = (invitationId: string): void => {
    ctx.core.setSentNotice(null);
    beginConfirm(ctx, { kind: "revoke", invitationId, message: CONFIRM_REVOKE_INVITATION });
  };
  const onConfirm = (): void => {
    const target = ctx.core.confirmTarget;
    if (target === null || ctx.busy || ctx.disabled) return;
    ctx.core.setMemberNotice(null);
    void executeConfirm({
      slug: ctx.slug,
      target,
      memberAction: ctx.core.memberAction,
      router: ctx.router,
      currentPath: ctx.currentPath,
      setLocked: ctx.core.setLocked,
      setConfirmTarget: ctx.core.setConfirmTarget,
      setMemberNotice: ctx.core.setMemberNotice,
      setSentNotice: ctx.core.setSentNotice,
      refresh: ctx.refresh,
    });
  };
  const onCancelConfirm = (): void => ctx.core.setConfirmTarget(null);
  return { onConfirm, onCancelConfirm, onRemoveClick, onTransferClick, onRevokeClick };
}

function createInvitationHandlers(ctx: ManagerContext): InvitationHandlers {
  const onInviteSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (ctx.busy || ctx.disabled) return;
    ctx.state.setInviteNotice(null);
    void submitInvitationRequest({
      slug: ctx.slug,
      state: ctx.state,
      inviteAction: ctx.core.inviteAction,
      tokenHolder: ctx.core.tokenHolder,
      router: ctx.router,
      currentPath: ctx.currentPath,
      setLocked: ctx.core.setLocked,
      refresh: ctx.refresh,
    });
  };
  const onHideToken = (): void => {
    ctx.core.tokenHolder.clear();
    ctx.state.setDisplayedToken(null);
    ctx.state.setCreatedInvitationId(null);
    ctx.state.setInviteNotice(null);
  };
  return { onInviteSubmit, onHideToken };
}

export function useMembersManager(slug: string, readOnly: boolean): MembersManagerController {
  const router = useRouter();
  const core = useMembersCore();
  const state = useInviteState();
  const currentPath = `/projects/${encodeURIComponent(slug)}/members`;
  const disabled = readOnly || core.locked;
  const busy = core.memberAction.pending || core.inviteAction.pending;
  const ctx: ManagerContext = {
    slug,
    router,
    currentPath,
    disabled,
    busy,
    core,
    state,
    refresh: () => router.refresh(),
  };
  return {
    disabled,
    busy,
    locked: core.locked,
    confirmTarget: core.confirmTarget,
    memberNotice: core.memberNotice,
    sentNotice: core.sentNotice,
    memberError: core.memberAction.error,
    invite: { ...state, pending: core.inviteAction.pending, error: core.inviteAction.error },
    ...createConfirmHandlers(ctx),
    ...createInvitationHandlers(ctx),
  };
}
