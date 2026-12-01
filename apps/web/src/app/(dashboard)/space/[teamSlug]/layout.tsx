import { notFound } from "next/navigation";

import { requireUser } from "@/features/auth/session";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug } from "@open-doing/core/features/teams/service";

// WHY: 成员校验必须在任何 loading 边界之上执行——若放在页面里，页面 await
// 后才抛 notFound()，会被最近的 loading 边界以 200 提前冲刷（soft-404），
// 使 flow05/07/08/09/13 钉住的 404 状态码断言失败；在布局里抛出则在首个
// 冲刷发生前就决定状态码。校验语义与各页面内既有校验完全一致
// （getTeamBySlug + getMembership 同一查询），代价是每团队页多一次主键级查询。
export default async function TeamSpaceLayout({
  children,
  params,
}: LayoutProps<"/space/[teamSlug]">) {
  const { teamSlug } = await params;
  const user = await requireUser();
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) notFound();
  return children;
}
