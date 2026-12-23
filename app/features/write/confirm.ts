// 写操作的二次确认文案。既有四类动作沿用 04-uiux §3.5；成员与邀请管理的新增文案
// 04-uiux 尚无对应行，先给出清晰中文说明并在交付说明里登记，待 04 文档回写。

export const CONFIRM_REMOVE_MEMBER =
  "移除后对方将立即失去该项目的访问权限，其发起的未完成合并请求将被关闭。";

export const CONFIRM_TRANSFER_OWNERSHIP =
  "交接后对方将成为该项目主编，你将不再是主编。此操作不可撤销。";

export const CONFIRM_REVOKE_INVITATION = "撤销后该邀请链接将立即失效，且无法恢复。";

export const CONFIRM_LEAVE_PROJECT =
  "退出后你将失去该项目的访问权限，如需继续参与需由主编重新邀请。";
