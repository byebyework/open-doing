"use client";

import { CheckIcon, PlusIcon, TagIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { Tag } from "@open-doing/types";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";

import { attrPillTriggerClass } from "@/features/projects/components/AttrPill";

import { tagColorStyle } from "./tag-colors";
import { TagPill } from "./TagPill";

/** 空间定位（与 TagManagerDialog 同形）。 */
export type PickerSpace = { kind: "team"; teamId: string } | { kind: "personal" };

/** TaskTagPicker 入参：受控多选，表单内随提交带上 tagIds。 */
export interface TaskTagPickerProps {
  space: PickerSpace;
  /** 当前空间标签池（RSC 注入）。 */
  pool: Tag[];
  value: string[];
  onChange: (tagIds: string[]) => void;
  /** false 时只读渲染已选 pills（无打开按钮）。 */
  canEdit: boolean;
  /** 触发器形态：pills（表单默认）| icon（表格/详情统一编辑入口）。 */
  trigger?: "pills" | "icon";
}

/**
 * 标签多选选项列表（DropdownMenuContent 内共用；表格单元格与表单同构交互）。
 * 勾选态由 vendored CheckboxItem 内建指示器承载（组件层统一 Task 4）。
 */
export function TagOptionList({
  pool,
  value,
  onToggle,
}: {
  pool: Tag[];
  value: string[];
  onToggle: (tagId: string) => void;
}) {
  if (pool.length === 0) {
    return <EmptyPoolHint />;
  }

  return (
    <>
      {pool.map((tag) => {
        const checked = value.includes(tag.id);
        const style = tagColorStyle(tag.color);
        return (
          <DropdownMenuCheckboxItem
            key={tag.id}
            checked={checked}
            onCheckedChange={() => onToggle(tag.id)}
            onSelect={(event) => event.preventDefault()}
            data-testid={`task-tag-option-${tag.id}`}
          >
            <span
              className="inline-block size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: style.color }}
              aria-hidden
            />
            <span className="truncate">{tag.name}</span>
          </DropdownMenuCheckboxItem>
        );
      })}
    </>
  );
}

function EmptyPoolHint() {
  const t = useTranslations("tags");
  return (
    <p className="px-1 py-2 text-[13px] text-[var(--muted-foreground)]">{t("emptyPool")}</p>
  );
}

/**
 * 任务标签多选控件：popover + 选项列表（≤50 个标签无需虚拟化，spec §6.6）。
 *
 * `trigger="pills"`（表单默认）：AttrPill 同款胶囊，显示标签图标 + 已选 pills；
 * `trigger="icon"`（表格 / 详情统一编辑入口）：小图标按钮，pill 展示
 * 与编辑动作分离（Hallmark 审计：chips represent values，动作集中一处）。
 * `canEdit=false` 时退化为已选标签的只读 pills。
 */
export function TaskTagPicker({
  pool,
  value,
  onChange,
  canEdit,
  trigger = "pills",
}: TaskTagPickerProps) {
  const t = useTranslations("tags");

  const selected = pool.filter((tag) => value.includes(tag.id));

  function toggle(tagId: string): void {
    onChange(
      value.includes(tagId)
        ? value.filter((id) => id !== tagId)
        : [...value, tagId],
    );
  }

  if (!canEdit) {
    return (
      <span className="inline-flex items-center gap-1">
        {selected.map((tag) => (
          <TagPill key={tag.id} name={tag.name} color={tag.color} />
        ))}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger === "icon" ? (
          <button
            type="button"
            data-testid="task-tag-picker-trigger"
            className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--border-default)] bg-transparent text-[var(--muted-foreground)] transition-colors hover:bg-[var(--purple-08)] hover:text-[var(--purple-600)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)]"
            aria-label={t("editTags")}
          >
            <PlusIcon className="size-3.5" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            data-testid="task-tag-picker-trigger"
            className={attrPillTriggerClass(false)}
            aria-label={t("editTags")}
          >
            <span className="text-[var(--color-text-muted)]">
              <TagIcon className="size-3.5" aria-hidden />
            </span>
            {selected.length === 0 ? (
              <span>{t("tagPickerEmpty")}</span>
            ) : (
              selected.map((tag) => (
                <TagPill key={tag.id} name={tag.name} color={tag.color} />
              ))
            )}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56" data-testid="task-tag-picker-content">
        <TagOptionList pool={pool} value={value} onToggle={toggle} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
