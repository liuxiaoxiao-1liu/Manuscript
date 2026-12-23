/**
 * 可见性裁决器（01 §10 第一层）的模块出口。
 *
 * 实现按职责拆分：矩阵数据、单资源判定、下推作用域、写能力。
 * 对外只需从这里导入，不需要关心拆分细节。
 */
export * from "./visibility-matrix";
export * from "./visibility-access";
export * from "./visibility-scopes";
export * from "./visibility-write";
