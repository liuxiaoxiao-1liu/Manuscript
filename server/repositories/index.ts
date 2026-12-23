// 数据访问层的唯一入口。上层（service）只从这里取原语，避免散落 import 造成分层穿透（07 §3）。
//
// 错误码与返回值的对应关系（01 §8）：
// - null            → not_found（行不存在或不可见）
// - 影响 0 行        → invalid_transition（期望状态/轮次已变）
// - appendMainRevision 失败且 code = main_advanced → 409 main_advanced（附 currentMainRevisionToken）
// - reconcileApprovedBase 成功且 conflict = true → 409 conflict_detected
//
// 锁序常量见 lock-order.ts，权威定义是 02 §5。
export * from "./branch-commits";
export * from "./branches";
export * from "./comments";
export * from "./contract-bindings";
export * from "./db-types";
export * from "./lock-order";
export * from "./main-revisions";
export * from "./members";
export * from "./merge-idempotency";
export * from "./merge-requests";
export * from "./mr-collaborators";
export * from "./mr-rounds";
export * from "./notifications";
export * from "./outcomes";
export * from "./outbox";
export * from "./paragraph-versions";
export * from "./paragraphs";
export * from "./projects";
export * from "./threads";
export * from "./users";
