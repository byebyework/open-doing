import { requireWorkspaceAccess } from "@/features/workspaces/access";

// WHY: 成员校验必须在任何 loading 边界之上执行——若放在页面里，页面 await
// 后才抛 notFound()，会被最近的 loading 边界以 200 提前冲刷（soft-404），
// 使 flow05/07/08/09/13 钉住的 404 状态码断言失败；在布局里抛出则在首个
// 冲刷发生前就决定状态码。校验语义与各页面内既有校验完全一致
// （getWorkspaceBySlug + getMembership 同一查询），代价是每工作空间页多一次主键级查询。
export default async function WorkspaceSpaceLayout({
  children,
  params,
}: LayoutProps<"/space/[workspaceSlug]">) {
  const { workspaceSlug } = await params;
  await requireWorkspaceAccess(workspaceSlug);
  return children;
}
