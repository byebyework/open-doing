import { PageContainer } from "@/components/ui/PageContainer";

// WHY: 骨架必须放在导航的目标分叉段（各模块目录的 loading.tsx）才能进入
// 导航 RSC 响应——差分渲染会裁剪共享段（(dashboard) layout/loading）的内容，
// 只携带分叉子树（probe5/7 实证）；本组件是全部16个分段 loading.tsx 的共享实现。
// (dashboard)/loading.tsx 不复存在：它位于 [workspaceSlug] 布局成员校验之上，
// 会把布局抛出的 notFound() 提前以 200 冲刷（soft-404，flow13 实证）。
export default function RouteLoadingSkeleton() {
  return (
    <PageContainer
      data-testid="route-loading-skeleton"
      aria-busy="true"
    >
      <div className="h-8 w-48 rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
      <div className="mt-3 h-4 w-72 rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
      <div className="mt-6 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--card)] p-4">
        <div className="flex flex-col gap-4">
          <div className="h-4 w-full rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
          <div className="h-4 w-[92%] rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
          <div className="h-4 w-[85%] rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
          <div className="h-4 w-[78%] rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
          <div className="h-4 w-[88%] rounded-[var(--radius-btn)] bg-[var(--surface-inset)]" />
        </div>
      </div>
    </PageContainer>
  );
}
