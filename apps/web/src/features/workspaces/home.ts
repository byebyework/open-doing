import { getDefaultWorkspaceForUser } from "@open-doing/core/features/workspaces/service";
import { spaceDashboardHref } from "@open-doing/core/lib/routes";
import { db, type DbClient } from "@open-doing/core/server/db/client";

/**
 * 登录 / 访问落地页 / 品牌链接 / 管理台返回业务区的统一落地地址：
 * 默认工作空间仪表盘；用户尚无默认工作空间时引导去新建工作空间。
 */
export async function resolveHomeHref(
  userId: string,
  client: DbClient = db,
): Promise<string> {
  const workspace = await getDefaultWorkspaceForUser(userId, client);
  return workspace ? spaceDashboardHref(workspace.slug) : "/workspaces/new";
}
