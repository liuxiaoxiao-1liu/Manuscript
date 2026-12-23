/**
 * 领域层统一出口。
 *
 * 分层：types（词汇与快照）→ notifications / visibility → transition-kernel →
 * transitions / membership-transitions → merge / invariants。
 * 错误层只返回 `ErrorCode`，HTTP 信封与状态码映射由 server/http 负责（01 §8）。
 */
export * from "./types";
export * from "./notifications";
export * from "./notification-inbox";
export * from "./visibility";
export * from "./transition-kernel";
export * from "./transitions";
export * from "./transitions-owner";
export * from "./transitions-review";
export * from "./membership-transitions";
export * from "./membership-sequence";
export * from "./merge";
export * from "./invariants";
export * from "./content-snapshot";

export type {
  CloseReason,
  ErrorCode,
  EventType,
  MrStatus,
  ProjectRole,
  ThreadStatus,
  TransitionId,
} from "@contracts/enums";
