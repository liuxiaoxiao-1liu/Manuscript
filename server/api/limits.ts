/**
 * 入参边界常量。
 *
 * 只放「形状」相关的数字与字符集：契约里写明的照抄章节号，契约未定义的在交付说明里
 * 登记为 `待定`，不在代码里冒充产品口径（AGENTS.md D-6）。
 */

/**
 * 07 §6：入参校验必须限制 body 大小。
 * 实际拦截发生在 HTTP 层读流阶段；本模块只提供唯一常量，避免各处再写一个 64KB。
 */
export const MAX_BODY_BYTES = 64 * 1024;

/** 01 §7：资源标识一律不透明 ID。上限 128 防止超长串污染日志与索引。 */
export const MAX_OPAQUE_ID_LENGTH = 128;

/**
 * 游标与快照令牌由服务端签发，长度上限与 server/http 的游标解码保持一致，
 * 否则同一串在两边结论相反（02 §10 只给了契约语义，未给长度）。
 */
export const MAX_OPAQUE_TOKEN_LENGTH = 512;

/**
 * 01 §7 的控制字符禁令：以字符串承载的标识不接受 CR/LF 等控制字符，
 * 否则同一条记录在日志里会被拆成多行。
 */
export const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

/** 02 §10：页大小上限 100；默认值未在文档定义，取 20（见交付说明「待定」）。 */
export const DEFAULT_PAGE_SIZE = 20;

/** 02 §7 的 `invitee_identity_type`；文档只要求它是字符串，此处只加上界。 */
export const MAX_IDENTITY_TYPE_LENGTH = 32;

/** 02 §7 的 `normalized_value`；上界取邮箱地址长度上限 320（见交付说明「待定」）。 */
export const MAX_NORMALIZED_VALUE_LENGTH = 320;

/** 02 §7 未给邀请有效期上限；720 小时（30 天）是本模块的防御性上界。 */
export const MAX_INVITE_EXPIRES_IN_HOURS = 720;
