/**
 * slug → projectId 的只读解析。
 *
 * 服务层的成员列表 / MR 列表 / MR 详情都按 `projectId` 入参（01 §7：对外只用 slug 寻址），
 * 因此路由层在这里做一次按 slug 的唯一键查询；不存在的 slug 与不可见资源同形返回 404（01 §8）。
 */
import { notVisible } from "@server/http";
import { getProjectBySlug } from "@server/repositories";
import { getServiceDatabase } from "@server/services";

export async function requireProjectIdBySlug(slug: string): Promise<string> {
  const project = await getProjectBySlug(getServiceDatabase(), slug);
  if (project === null) {
    throw notVisible();
  }
  return project.id;
}
