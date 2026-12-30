"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { WorkspaceRole } from "@open-doing/types";

import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";
import { applyActionErrors } from "@/lib/action-form";

import { inviteMemberAction } from "../invites/actions";
import { GuestProjectPicker, type GuestProjectOption } from "./GuestProjectPicker";

/** 角色 -> i18n 文案 key（owner 只能经转让获得，不进选项）。 */
const ROLE_KEYS: Record<Exclude<WorkspaceRole, "owner">, "roleAdmin" | "roleMember" | "roleGuest"> = {
  admin: "roleAdmin",
  member: "roleMember",
  guest: "roleGuest",
};

export interface InviteMemberFormProps {
  workspaceId: string;
  /** 服务端按角色任命边界算好的可邀请角色（admin 不能邀 admin）。 */
  assignableRoles: Exclude<WorkspaceRole, "owner">[];
  /** 工作空间全部项目：邀请角色为 guest 时必选至少一个。 */
  projectOptions: GuestProjectOption[];
}

/**
 * 邀请成员表单（客户端交互层）：输入对方 UID、选择角色即可邀请。
 *
 * 输入框带 `doing_` 前缀，用户只填后缀；角色选项按服务端裁剪的
 * `assignableRoles` 渲染（默认 member），选 guest 时必须勾选白名单项目。
 * 校验与错误文案（「UID 无效」等）在 server action 双侧兜底。
 */
export function InviteMemberForm({
  workspaceId,
  assignableRoles,
  projectOptions,
}: InviteMemberFormProps) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // zod schema 在组件内构建:必填文案取自 next-intl。
  const schema = z
    .object({
      uid: z.string().min(1, t("uidRequired")),
      role: z.string(),
      projectIds: z.array(z.string()),
    })
    .superRefine((values, ctx) => {
      if (values.role === "guest" && values.projectIds.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["projectIds"],
          message: t("guestProjectsRequired"),
        });
      }
    });
  type InviteValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<InviteValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      uid: "",
      role: assignableRoles.includes("member") ? "member" : assignableRoles[0]!,
      projectIds: [],
    },
  });
  const { ref: uidRef, ...uidField } = register("uid");

  const role = watch("role");
  const selectedProjectIds = watch("projectIds");

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    try {
      const inviteRole = values.role as Exclude<WorkspaceRole, "owner">;
      const result = await inviteMemberAction({
        workspaceId,
        uid: `doing_${values.uid.trim()}`,
        role: inviteRole,
        projectIds: inviteRole === "guest" ? values.projectIds : undefined,
      });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) =>
            setError(name as keyof InviteValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

      toast.success(t("inviteSent"));
      setValue("uid", "");
      setValue("projectIds", []);
      router.refresh();
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <div>
      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="invite-uid">{t("uidLabel")}</Label>
          {/* doing_ 前缀壳：复刻 antd Input prefix 的形态。 */}
          <div className="flex h-[var(--input-height)] items-center rounded-[var(--radius-8)] border border-input bg-card px-3 shadow-xs transition-[color,box-shadow] focus-within:ring-[3px] focus-within:ring-ring/40">
            <span className="select-none text-[14px] text-[var(--ink-400)]" aria-hidden="true">
              doing_
            </span>
            <Input
              id="invite-uid"
              type="text"
              className="h-7 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
              placeholder={t("uidPlaceholder")}
              maxLength={6}
              data-testid="invite-uid-input"
              aria-invalid={errors.uid ? true : undefined}
              aria-describedby={errors.uid ? "invite-uid-error" : undefined}
              disabled={submitting}
              {...uidField}
              ref={(node) => {
                uidRef(node);
                // WHY: 设置页内容流式晚于用户操作挂载时，autoFocus 会把焦点从已打开的菜单里抢走（非 modal 菜单遇焦点外移即关闭）；仅在无人持有焦点时聚焦。
                if (node && document.activeElement === document.body) node.focus();
              }}
            />
          </div>
          {errors.uid ? (
            <p id="invite-uid-error" className="text-[13px] text-[var(--error)]">
              {errors.uid.message}
            </p>
          ) : (
            <p className="text-[12px] text-[var(--ink-400)]">{t("uidExtra")}</p>
          )}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="invite-role">{t("roleLabel")}</Label>
          <Select
            value={role}
            onValueChange={(next) => setValue("role", next)}
          >
            <SelectTrigger
              id="invite-role"
              className="w-full"
              aria-label={t("roleLabel")}
              data-testid="invite-role-select"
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
          {errors.role ? (
            <p className="text-[13px] text-[var(--error)]">{errors.role.message}</p>
          ) : null}
        </div>

        {role === "guest" ? (
          <div className="mb-4 flex flex-col gap-2">
            <span className="text-[13px] font-medium text-[var(--ink-900)]">
              {t("guestProjectsLabel")}
            </span>
            <GuestProjectPicker
              projects={projectOptions}
              value={selectedProjectIds}
              onChange={(ids) => setValue("projectIds", ids, { shouldValidate: true })}
              invalid={errors.projectIds !== undefined}
              disabled={submitting}
            />
            {errors.projectIds ? (
              <p role="alert" className="text-[13px] text-[var(--error)]">
                {errors.projectIds.message}
              </p>
            ) : null}
          </div>
        ) : null}

        <Button type="submit" disabled={submitting} data-testid="invite-send-button">
          {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
          {t("sendInvite")}
        </Button>
      </form>
    </div>
  );
}
