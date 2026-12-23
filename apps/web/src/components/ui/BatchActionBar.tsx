"use client";

import { motion } from "motion/react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { cn } from "@/lib/utils";

import type { BatchActionDef } from "./DataTable";

/**
 * 批量操作条（设计文档 §5.1）：选中后自视口底部浮出，含已选计数、操作按钮与
 * 取消。删除类动作（confirm）先弹 ConfirmModal 再执行——执行期间保持开启
 * （loading），成功由调用方关闭并清空选择。menu 动作经 vendored DropdownMenu
 * 展开选项（页面级 portal，勿在 dialog 作用域内查询——见 radix-menu-e2e 惯例）。
 */
export function BatchActionBar({
  actions,
  selectedIds,
  labels,
  selectedCount,
  onClear,
  testIdPrefix,
}: {
  actions: BatchActionDef[];
  selectedIds: string[];
  labels: { selectedCount: (count: number) => string; cancel: string };
  selectedCount: number;
  onClear: () => void;
  testIdPrefix: string;
}) {
  const [confirming, setConfirming] = useState<BatchActionDef | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);

  async function run(action: BatchActionDef, value?: string) {
    setRunningKey(action.key);
    let succeeded = false;
    try {
      if (action.kind === "button") {
        await action.onSelect(selectedIds);
      } else {
        await action.onSelect(selectedIds, value ?? "");
      }
      onClear();
      succeeded = true;
    } catch {
      // Action owners surface the failure and keep the selection for retry.
    } finally {
      setRunningKey(null);
      if (succeeded) setConfirming(null);
    }
  }

  return (
    <>
      <motion.div
        data-testid={`${testIdPrefix}-batch-bar`}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0, 0, 0.2, 1] }}
        className="fixed inset-x-0 bottom-6 z-50 mx-auto flex w-fit items-center gap-3 rounded-[var(--radius-panel)] border border-[var(--border-default)] bg-[var(--surface-white)] px-5 py-3 shadow-[var(--shadow-modal)]"
      >
        <span className="text-[13px] font-semibold text-[var(--ink-900)]">
          {labels.selectedCount(selectedCount)}
        </span>
        <span className="h-5 w-px bg-[var(--border-default)]" aria-hidden="true" />
        {actions.map((action) => (
          <ActionControl
            key={action.key}
            action={action}
            disabled={runningKey !== null}
            testIdPrefix={testIdPrefix}
            onButton={() => {
              if (action.kind === "button" && action.confirm) {
                setConfirming(action);
              } else {
                void run(action);
              }
            }}
            onMenuSelect={(value) => run(action, value)}
          />
        ))}
        <button
          type="button"
          data-testid={`${testIdPrefix}-batch-cancel`}
          aria-label={labels.cancel}
          onClick={onClear}
          className="cursor-pointer rounded-[var(--radius-xs)] p-1 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--ink-900)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </button>
      </motion.div>

      {confirming?.kind === "button" && confirming.confirm ? (
        <ConfirmModal
          open
          title={confirming.confirm.title}
          content={confirming.confirm.description}
          confirmText={confirming.confirm.confirmLabel}
          danger
          loading={runningKey === confirming.key}
          okButtonProps={{ "data-testid": "batch-confirm-button" }}
          onConfirm={() => void run(confirming)}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
    </>
  );
}

function ActionControl({
  action,
  disabled,
  testIdPrefix,
  onButton,
  onMenuSelect,
}: {
  action: BatchActionDef;
  disabled: boolean;
  testIdPrefix: string;
  onButton: () => void;
  /** menu 动作的选项选择回调（BatchActionBar 绑定 run；ActionControl 无 run 作用域）。 */
  onMenuSelect: (value: string) => Promise<void>;
}) {
  const testid = `${testIdPrefix}-batch-${action.key}`;
  const buttonClass = cn(
    "inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-btn)] px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50",
    action.kind === "button" && action.tone === "danger"
      ? "bg-[var(--error-bg)] text-[var(--error)] hover:bg-[var(--error)]/20"
      : "bg-[var(--surface-cool)] text-[var(--purple-700)] hover:bg-[var(--purple-14)]",
  );

  if (action.kind === "menu") {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" data-testid={testid} className={buttonClass}>
            {action.label}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center">
          {action.options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              data-testid={`${testid}-${option.value}`}
              onSelect={() => void onMenuSelect(option.value)}
            >
              {option.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <button type="button" data-testid={testid} disabled={disabled} className={buttonClass} onClick={onButton}>
      {action.label}
    </button>
  );
}
