"use client";

import type {
  ProjectDependencies,
  ProjectDependencyCandidate,
  ProjectDependencyDirection,
} from "@open-doing/types";
import { WaypointsIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";

import {
  DependencyPickerList,
  type DependencyPickerRowProps,
} from "./DependencyPickerList";

export interface DependencyMenuProps {
  pool: ProjectDependencyCandidate[];
  blocking: string[];
  blockedBy: string[];
  onChange: (next: ProjectDependencies) => void;
  testIdPrefix: string;
  grouped: boolean;
}

const TRIGGER_CLASS =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-[13px] leading-none text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] disabled:opacity-50";

// WHY: outline-solid 重开焦点轮廓——vendored 基类的 outline-hidden 把
// --tw-outline-style 钉为 none，单独的 outline-2 只读该变量不会生效。
const SUB_TRIGGER_CLASS =
  "cursor-pointer text-[13px] hover:bg-[var(--color-surface-hover)] focus:bg-[var(--color-surface-hover)] focus:text-[var(--color-text)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text)] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]";

const MENU_ROW_CLASS =
  "cursor-pointer text-[13px] hover:bg-[var(--color-surface-hover)] focus:bg-[var(--color-surface-hover)] focus:text-[var(--color-text)] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]";

function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

/**
 * 属性行「依赖」pill + DropdownMenu（草稿态）：Label「添加依赖」下挂
 * 「被阻塞…/阻塞…」两个二级子菜单，子菜单内为分组勾选列表；勾选只更新
 * 调用方草稿，随表单提交保存。`onSelect` 阻止默认关闭以支持连续多选。
 */
export function DependencyMenu({
  pool,
  blocking,
  blockedBy,
  onChange,
  testIdPrefix,
  grouped,
}: DependencyMenuProps) {
  const t = useTranslations("projects");
  const count = blocking.length + blockedBy.length;

  const toggle = (direction: ProjectDependencyDirection) => (id: string) => {
    const next: ProjectDependencies =
      direction === "blocking"
        ? { blocking: toggleId(blocking, id), blockedBy }
        : { blocking, blockedBy: toggleId(blockedBy, id) };
    onChange(next);
  };

  const menuRow = ({ content, checked, testId, onToggle }: DependencyPickerRowProps) => (
    <DropdownMenuCheckboxItem
      data-testid={testId}
      checked={checked}
      onSelect={(event) => event.preventDefault()}
      onCheckedChange={onToggle}
      className={MENU_ROW_CLASS}
    >
      <span className="min-w-0 max-w-[220px] flex-1 truncate">{content}</span>
    </DropdownMenuCheckboxItem>
  );

  const picker = (
    direction: ProjectDependencyDirection,
    selected: string[],
  ) => (
    <DependencyPickerList
      candidates={pool}
      selected={selected}
      onToggle={toggle(direction)}
      testIdPrefix={testIdPrefix}
      direction={direction}
      grouped={grouped}
      asItem={menuRow}
    />
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid={`${testIdPrefix}-dependencies-trigger`} className={TRIGGER_CLASS}>
          <span className="text-[var(--color-text-muted)]">
            <WaypointsIcon className="size-3.5" aria-hidden />
          </span>
          <span>{t("dependenciesPill")}</span>
          {count > 0 ? (
            <span className="font-medium text-[var(--color-primary)]">{count}</span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[200px]">
        <DropdownMenuLabel>{t("dependenciesMenuLabel")}</DropdownMenuLabel>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid={`${testIdPrefix}-dependencies-blockedby-sub`}
            className={SUB_TRIGGER_CLASS}
          >
            {t("dependencyBlockedBySub")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-[220px]">
            {picker("blockedBy", blockedBy)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid={`${testIdPrefix}-dependencies-blocking-sub`}
            className={SUB_TRIGGER_CLASS}
          >
            {t("dependencyBlockingSub")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-[220px]">
            {picker("blocking", blocking)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
