"use client";

import type { ProjectDependencyCandidate, ProjectDependencyDirection } from "@open-doing/types";
import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, type ReactNode } from "react";

/** 行包装入参：`asItem` 注入原语时由调用方决定外壳（菜单 CheckboxItem / Popover button）。 */
export interface DependencyPickerRowProps {
  content: ReactNode;
  checked: boolean;
  testId: string;
  onToggle: () => void;
}

export interface DependencyPickerListProps {
  candidates: ProjectDependencyCandidate[];
  selected: string[];
  onToggle: (id: string) => void;
  testIdPrefix: string;
  direction: ProjectDependencyDirection;
  grouped: boolean;
  /**
   * 行原语注入。缺省 plain button（Popover 直用）；菜单内传
   * DropdownMenuCheckboxItem 工厂以接入 Radix 键盘导航与选中指示。
   */
  asItem?: (row: DependencyPickerRowProps) => ReactNode;
}

const ROW_CLASS =
  "flex w-full cursor-pointer items-center gap-2 rounded-[var(--radius-6)] px-2 py-1.5 text-left text-[13px] text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]";

const GROUP_HEADER_CLASS =
  "py-1.5 pr-2 pl-8 text-[12px] text-[var(--color-text-muted)]";

const EMPTY_CLASS = "px-2 py-1.5 text-[13px] text-[var(--color-text-muted)]";

function PlainRow({ content, checked, testId, onToggle }: DependencyPickerRowProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={checked}
      className={ROW_CLASS}
      onClick={onToggle}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center">
        {checked ? <CheckIcon className="size-3.5" aria-hidden /> : null}
      </span>
      <span className="min-w-0 max-w-[220px] flex-1 truncate">{content}</span>
    </button>
  );
}

/**
 * 依赖候选分组勾选列表（表单子菜单与详情 `+` Popover 共用）。
 *
 * `grouped &&` 存在「我负责的」候选时按 `mine` 分两组（组头仅渲染非空组），
 * 否则平铺；空池渲染单行空态。勾选即调 `onToggle`，无确定按钮。
 */
export function DependencyPickerList({
  candidates,
  selected,
  onToggle,
  testIdPrefix,
  direction,
  grouped,
  asItem = (row) => <PlainRow {...row} />,
}: DependencyPickerListProps) {
  const t = useTranslations("projects");

  if (candidates.length === 0) {
    return <div className={EMPTY_CLASS}>{t("dependenciesEmpty")}</div>;
  }

  const renderRow = (candidate: ProjectDependencyCandidate) => (
    <Fragment key={candidate.id}>
      {asItem({
        content: candidate.name,
        checked: selected.includes(candidate.id),
        testId: `${testIdPrefix}-dependencies-option-${direction}-${candidate.id}`,
        onToggle: () => onToggle(candidate.id),
      })}
    </Fragment>
  );

  const showGroups = grouped && candidates.some((candidate) => candidate.mine);
  if (!showGroups) {
    return <>{candidates.map(renderRow)}</>;
  }

  const mine = candidates.filter((candidate) => candidate.mine);
  const others = candidates.filter((candidate) => !candidate.mine);

  return (
    <>
      {mine.length > 0 ? (
        <div className={GROUP_HEADER_CLASS}>{t("dependencyGroupMine")}</div>
      ) : null}
      {mine.map(renderRow)}
      {others.length > 0 ? (
        <div className={GROUP_HEADER_CLASS}>{t("dependencyGroupOthers")}</div>
      ) : null}
      {others.map(renderRow)}
    </>
  );
}
