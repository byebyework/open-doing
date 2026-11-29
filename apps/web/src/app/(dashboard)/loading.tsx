// WHY: 置于冻结的 (dashboard)/layout.tsx 之下、所有 /space 模块导航的重渲染
// 范围内；此层级同时让 Next 对这些动态路由预取 loading 外壳（无边界时预取被跳过）。
export default function DashboardLoading() {
  return (
    <div
      data-testid="route-loading-skeleton"
      className="mx-auto w-full min-w-0 max-w-[1320px]"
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
    </div>
  );
}
