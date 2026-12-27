"use client";

import type {
  ProjectDependencyCandidate,
  ProjectDependencyDirection,
  ProjectDependencyRef,
} from "@open-doing/types";
import { BoxIcon, PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { ActionResult } from "@/features/auth/actions";
import {
  addProjectDependencyAction as addTeamProjectDependencyAction,
  removeProjectDependencyAction as removeTeamProjectDependencyAction,
} from "@/features/projects/actions";
import {
  addProjectDependencyAction as addPersonalProjectDependencyAction,
  removeProjectDependencyAction as removePersonalProjectDependencyAction,
} from "@/features/personal/projects/actions";

import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/shadcn/dropdown-menu";
import { AttrPillMenu } from "./AttrPillMenu";

import { DependencyPickerList } from "./DependencyPickerList";
import { type ProjectFormSpace } from "./ProjectForm";

export interface DependencyRowsProps {
  space: ProjectFormSpace;
  /** 详情页路由前缀（团队 `/space/{teamSlug}`、个人 `/space/personal`）。 */
  spacePath: string;
  projectId: string;
  dependencies: { blocking: ProjectDependencyRef[]; blockedBy: ProjectDependencyRef[] };
  pool: ProjectDependencyCandidate[];
  canManage: boolean;
  variant: "panel" | "overview";
  testIdPrefix: "properties" | "overview";
}

/** 上「被阻塞」下「阻塞」。 */
const ROW_ORDER: readonly ProjectDependencyDirection[] = ["blockedBy", "blocking"];

const CHIP_CLASS =
  "group inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] py-1.5 pr-1.5 pl-2.5 text-[13px] leading-none text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]";

const REMOVE_CLASS =
  "ml-0.5 shrink-0 cursor-pointer rounded-full p-0.5 text-[var(--color-text-muted)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:text-[var(--color-error)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]";

/**
 * 详情页依赖行（Properties 卡与概览主列共用，即时保存）：
 * 上「被阻塞」下「阻塞」，chip 跳转对方详情，`×` 调 remove、`+` Popover
 * 勾选调 add（成功 `router.refresh()`，失败 toast）。每行仅在该方向非空
 * 或 `canManage` 时渲染；两行都不满足则整体零占位。
 */
export function DependencyRows({
  space,
  spacePath,
  projectId,
  dependencies,
  pool,
  canManage,
  variant,
  testIdPrefix,
}: DependencyRowsProps) {
  const t = useTranslations("projects");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const router = useRouter();

  const applyResult = async (run: Promise<ActionResult<null>>) => {
    try {
      const result = await run;
      if (!result.ok) {
        toast.error(result.errors.form ?? tErrors("operationFailed"));
        return;
      }
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    }
  };

  const addDependency = (direction: ProjectDependencyDirection, targetId: string) =>
    applyResult(
      space.kind === "team"
        ? addTeamProjectDependencyAction({ teamId: space.teamId, projectId, direction, targetId })
        : addPersonalProjectDependencyAction(projectId, { direction, targetId }),
    );

  const removeDependency = (direction: ProjectDependencyDirection, targetId: string) =>
    applyResult(
      space.kind === "team"
        ? removeTeamProjectDependencyAction({
            teamId: space.teamId,
            projectId,
            direction,
            targetId,
          })
        : removePersonalProjectDependencyAction(projectId, { direction, targetId }),
    );

  const candidatesFor = (direction: ProjectDependencyDirection) => {
    const selected = new Set(dependencies[direction].map((ref) => ref.id));
    return pool.filter(
      (candidate) => candidate.id !== projectId && !selected.has(candidate.id),
    );
  };

  const chip = (ref: ProjectDependencyRef, direction: ProjectDependencyDirection) => (
    <Link key={ref.id} href={`${spacePath}/projects/${ref.slug}`} className={CHIP_CLASS}>
      <BoxIcon className="size-3.5 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
      <span className="min-w-0 max-w-[180px] truncate">{ref.name}</span>
      {canManage ? (
        <button
          type="button"
          data-testid={`${testIdPrefix}-dependency-remove-${direction}-${ref.id}`}
          aria-label={t("dependencyRemove")}
          className={REMOVE_CLASS}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void removeDependency(direction, ref.id);
          }}
        >
          <XIcon className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </Link>
  );

  const addPill = (direction: ProjectDependencyDirection) => (
    <AttrPillMenu
      quiet
      testid={`${testIdPrefix}-dependency-add-${direction}`}
      icon={<PlusIcon className="size-3.5" aria-hidden="true" />}
      label=""
      contentClassName="w-[240px]"
    >
      <div className="flex max-h-56 flex-col overflow-y-auto">
        <DependencyPickerList
          candidates={candidatesFor(direction)}
          selected={dependencies[direction].map((ref) => ref.id)}
          onToggle={(id) => void addDependency(direction, id)}
          testIdPrefix={testIdPrefix}
          direction={direction}
          grouped={space.kind === "team"}
        />
      </div>
    </AttrPillMenu>
  );

  const rows = ROW_ORDER.map((direction) => {
    const refs = dependencies[direction];
    if (refs.length === 0 && !canManage) return null;
    const label =
      direction === "blockedBy"
        ? t("dependencyBlockedByLabel")
        : t("dependencyBlockingLabel");
    const content = (
      <>
        {refs.map((ref) => chip(ref, direction))}
        {canManage ? addPill(direction) : null}
      </>
    );
    const testid = `${testIdPrefix}-dependencies-${direction}-row`;
    if (variant === "panel") {
      return (
        <div
          key={direction}
          className="grid min-h-[var(--task-detail-property-row-height)] grid-cols-[var(--task-detail-label-width)_minmax(0,1fr)] items-center gap-3"
          data-testid={testid}
        >
          <span className="min-w-0 truncate text-[12px] leading-5 text-[var(--color-text-muted)]">{label}</span>
          <span className="flex min-w-0 flex-wrap items-center justify-end gap-1">{content}</span>
        </div>
      );
    }
    return (
      <div
        key={direction}
        className="flex flex-wrap items-center gap-2 text-[13px]"
        data-testid={testid}
      >
        <span className="text-[13px] text-[var(--color-text-muted)]">{label}</span>
        <span className="flex flex-wrap items-center gap-1">{content}</span>
      </div>
    );
  });

  if (rows.every((row) => row === null)) return null;
  return <>{rows}</>;
}
