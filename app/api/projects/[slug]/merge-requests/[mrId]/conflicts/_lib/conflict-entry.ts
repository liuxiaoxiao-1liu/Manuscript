/**
 * 冲突面板双视图的入口选择（02 §9、03 §3）。
 *
 * 路由只按「当前用户与 MR 的关系」选择对应服务函数，两版 DTO 各自透传、互不合并；
 * 可见性与归档等裁决全部由服务层完成（01 §5、02 §10）。
 */
import { getMr } from "@server/repositories";
import {
  getConflictPanelForAuthor,
  getConflictPanelForOwner,
  getServiceDatabase,
  type AuthorConflictPanel,
  type OwnerConflictPanel,
} from "@server/services";

export type ConflictPanelView = OwnerConflictPanel | AuthorConflictPanel;

/**
 * 为什么发起人优先：03 §3 规定叠加身份时按「发起人 > 主编」呈现，
 * 同一人既主编又是发起人时返回受限版。
 */
export async function loadConflictPanel(
  actorId: string,
  projectId: string,
  mrId: string,
): Promise<ConflictPanelView> {
  const mr = await getMr(getServiceDatabase(), mrId);
  if (mr !== null && mr.projectId === projectId && mr.authorId === actorId) {
    return getConflictPanelForAuthor(actorId, projectId, mrId);
  }
  return getConflictPanelForOwner(actorId, projectId, mrId);
}
