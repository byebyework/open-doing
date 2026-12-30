"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import type { WorkspaceRole } from "@open-doing/types";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/shadcn/button";
import { Label } from "@/components/ui/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";

import { changeMemberRoleAction } from "../members/actions";
import { GuestProjectPicker, type GuestProjectOption } from "./GuestProjectPicker";

/** 角色 -> i18n 文案 key（owner 只能经转让获得，不进选项）。 */
const ROLE_KEYS: Record<Exclude<WorkspaceRole, "owner">, "roleAdmin" | "roleMember" | "roleGuest"> = {
  admin: "roleAdmin",
  member: "roleMember",
  guest: "roleGuest",
};

export interface MemberRoleControlProps {
  workspaceSlug: string;
  userId: string;
  userName: string;
  /** 当前角色（下拉默认值；不在可选项时回退首项）。 */
  currentRole: WorkspaceRole;
  /** 服务端按角色任命边界算好的可选项（owner 行 / 越界行不含本控件）。 */
  assignableRoles: Exclude<WorkspaceRole, "owner">[];
  /** 工作空间全部项目：目标角色为 guest 时必选至少一个。 */
  projectOptions: GuestProjectOption[];
}

/**
 * 成员行「更改角色」控件（owner/admin 可见，选项按角色边界服务端裁剪）。
 *
 * 目标角色选 guest 时必须勾选至少一个白名单项目；失败时弹窗保持并展示
 * action 返回的字段/表单错误，成功后刷新成员列表。
 */
export function MemberRoleControl({
  workspaceSlug,
  userId,
  userName,
  currentRole,
  assignableRoles,
  projectOptions,
}: MemberRoleControlProps) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<WorkspaceRole>(currentRole);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleOpen() {
    // 每次打开回到当前角色，避免残留上次未提交的选择。
    // owner 只能经转让获得，不在可选项里——越界时回退首项。
    setRole(
      (assignableRoles as readonly WorkspaceRole[]).includes(currentRole)
        ? currentRole
        : assignableRoles[0]!,
    );
    setProjectIds([]);
    setError(null);
    setOpen(true);
  }

  async function handleConfirm() {
    if (role === "guest" && projectIds.length === 0) {
      setError(t("guestProjectsRequired"));
      return;
    }

    setSubmitting(true);

    try {
      const result = await changeMemberRoleAction({
        workspaceSlug,
        userId,
        role,
        projectIds: role === "guest" ? projectIds : undefined,
      });

      if (!result.ok) {
        setError(result.errors.projectIds ?? result.errors.form ?? t("roleChangeFailed"));
        return;
      }

      toast.success(t("roleChangeSaved"));
      setOpen(false);
      router.refresh();
    } catch {
      setError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        data-testid={`member-role-button-${userId}`}
        onClick={handleOpen}
      >
        {t("changeRole")}
      </Button>

      <ConfirmModal
        open={open}
        title={t("changeRoleTitle", { name: userName })}
        content={
          <div>
            <div className="mb-4 flex flex-col gap-2">
              <Label htmlFor={`member-role-select-${userId}`}>{t("roleLabel")}</Label>
              <Select
                value={role}
                onValueChange={(next) => {
                  setRole(next as WorkspaceRole);
                  setError(null);
                }}
              >
                <SelectTrigger
                  id={`member-role-select-${userId}`}
                  className="w-full"
                  aria-label={t("roleLabel")}
                  data-testid={`member-role-select-${userId}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {assignableRoles.map((assignable) => (
                    <SelectItem key={assignable} value={assignable}>
                      {t(ROLE_KEYS[assignable])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {role === "guest" ? (
              <div className="flex flex-col gap-2">
                <span className="text-[13px] font-medium text-[var(--ink-900)]">
                  {t("guestProjectsLabel")}
                </span>
                <GuestProjectPicker
                  projects={projectOptions}
                  value={projectIds}
                  onChange={(ids) => {
                    setProjectIds(ids);
                    setError(null);
                  }}
                  invalid={error !== null}
                  disabled={submitting}
                />
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="mt-3 text-[13px] text-[var(--error)]">
                {error}
              </p>
            ) : null}
          </div>
        }
        confirmText={t("saveChanges")}
        loading={submitting}
        okButtonProps={{ "data-testid": "member-role-confirm-button" }}
        onConfirm={handleConfirm}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
