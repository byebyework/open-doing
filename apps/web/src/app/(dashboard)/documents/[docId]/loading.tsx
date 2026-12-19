/**
 * 编辑页加载骨架（静态占位，无动画——UI 动效统一走 Motion，骨架不值得）。
 */
export default function Loading() {
  return (
    <div className="flex flex-col">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--border-default)] bg-[var(--surface-white)] px-4 min-[861px]:px-5">
        <div className="h-3.5 w-52 rounded bg-[var(--surface-subtle)]" />
        <div className="ml-auto h-7 w-16 rounded-lg bg-[var(--surface-subtle)]" />
      </div>
      <div className="flex justify-center px-6 pt-7 min-[861px]:px-8">
        <div className="w-full max-w-[760px]">
          <div className="h-9 w-2/3 rounded bg-[var(--surface-subtle)]" />
          <div className="mt-4 h-3.5 w-36 rounded bg-[var(--surface-subtle)]" />
          <div className="mt-8 space-y-3">
            <div className="h-3.5 w-full rounded bg-[var(--surface-subtle)]" />
            <div className="h-3.5 w-5/6 rounded bg-[var(--surface-subtle)]" />
            <div className="h-3.5 w-3/4 rounded bg-[var(--surface-subtle)]" />
          </div>
        </div>
      </div>
    </div>
  );
}
