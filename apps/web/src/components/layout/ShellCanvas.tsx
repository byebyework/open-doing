"use client";

import type { ReactNode } from "react";

import { useSidebarCollapsed } from "./SidebarShell";

const CANVAS_BASE =
  "flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-white)] shadow-[var(--shadow-rest)] my-2 mr-2 transition-[margin] duration-[420ms] ease-[cubic-bezier(0.4,0,0.2,1)]";

export function ShellCanvas({
  topbar,
  children,
}: {
  topbar: ReactNode;
  children: ReactNode;
}) {
  const collapsed = useSidebarCollapsed();

  return (
    <div
      className={`${CANVAS_BASE} ${collapsed ? "ml-2" : "ml-2 min-[861px]:ml-0"}`}
    >
      {topbar}
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="px-4 py-6 min-[861px]:px-6">{children}</div>
      </main>
    </div>
  );
}
