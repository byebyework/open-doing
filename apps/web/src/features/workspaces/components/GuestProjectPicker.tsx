"use client";

import { useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/shadcn/checkbox";
import { Label } from "@/components/ui/shadcn/label";

export interface GuestProjectOption {
  id: string;
  name: string;
}

export interface GuestProjectPickerProps {
  /** 工作空间全部项目（服务端按可见性取好后传入）。 */
  projects: GuestProjectOption[];
  /** 已选项目 id 列表（受控）。 */
  value: string[];
  onChange: (projectIds: string[]) => void;
  /** 置 true 时勾选框带红色边框（服务端/客户端校验报错后的反馈）。 */
  invalid?: boolean;
  /** 禁用（提交中）。 */
  disabled?: boolean;
}

/**
 * 游客项目白名单勾选列表（owner/admin 邀请 / 改角色 / 审批加入申请共用）。
 *
 * 游客只可见白名单项目，因此选定游客角色时必须至少勾选一个项目；
 * 校验在表单层与 server action 双侧执行，这里只负责选择交互。
 */
export function GuestProjectPicker({
  projects,
  value,
  onChange,
  invalid = false,
  disabled = false,
}: GuestProjectPickerProps) {
  const t = useTranslations("teams");

  function toggle(projectId: string, checked: boolean) {
    onChange(
      checked
        ? [...value, projectId]
        : value.filter((id) => id !== projectId),
    );
  }

  return (
    <div
      role="group"
      aria-label={t("guestProjectsLabel")}
      data-testid="guest-project-picker"
      className={
        invalid
          ? "rounded-[var(--radius-8)] border border-[var(--error)] p-2"
          : "rounded-[var(--radius-8)] border border-[var(--border-default)] p-2"
      }
    >
      {projects.length === 0 ? (
        <p className="px-1 py-1.5 text-[13px] text-[var(--ink-400)]">
          {t("guestProjectsEmpty")}
        </p>
      ) : (
        <div className="flex flex-col">
          {projects.map((project) => {
            const checked = value.includes(project.id);
            return (
              <Label
                key={project.id}
                htmlFor={`guest-project-${project.id}`}
                className="flex cursor-pointer items-center gap-2.5 rounded-[var(--radius-6)] px-1 py-1.5 text-[13px] font-normal text-[var(--ink-900)] hover:bg-[var(--surface-subtle)]"
              >
                <Checkbox
                  id={`guest-project-${project.id}`}
                  data-testid={`guest-project-option-${project.id}`}
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={(next) => toggle(project.id, next === true)}
                />
                <span className="min-w-0 truncate">{project.name}</span>
              </Label>
            );
          })}
        </div>
      )}
    </div>
  );
}
