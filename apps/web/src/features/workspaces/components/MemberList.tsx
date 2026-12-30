import { displayName, type WorkspaceRole } from "@open-doing/types";
import { getTranslations } from "next-intl/server";

import { canManageRoleChange } from "@open-doing/core/features/workspaces/permissions";

import { UserAvatar } from "@/components/ui/UserAvatar";
import { formatTaskTimestamp } from "@/lib/date-display";
import { Badge } from "@/components/ui/shadcn/badge";

import { RemoveMemberButton } from "../members/components/RemoveMemberButton";
import { MemberRoleControl } from "./MemberRoleControl";
import type { GuestProjectOption } from "./GuestProjectPicker";
import type { MemberView } from "@open-doing/core/features/workspaces/service";

/** 可任命角色全集（owner 只能经转让获得，任何角色变更都不产生 owner）。 */
const ASSIGNABLE_ROLES: Exclude<WorkspaceRole, "owner">[] = ["admin", "member", "guest"];

/** 角色 -> Badge 变体（语言无关，取 tokens.css 状态色组）；文案 key 见 ROLE_KEYS。 */
const ROLE_VARIANTS: Record<WorkspaceRole, "info" | "neutral"> = {
  owner: "info",
  admin: "info",
  member: "neutral",
  guest: "neutral",
};

const ROLE_KEYS: Record<WorkspaceRole, "roleOwner" | "roleAdmin" | "roleMember" | "roleGuest"> = {
  owner: "roleOwner",
  admin: "roleAdmin",
  member: "roleMember",
  guest: "roleGuest",
};

/** 性别取值 -> i18n key（口径与注册 / 个人资料表单一致）。 */
const GENDER_KEYS: Record<NonNullable<MemberView["user"]["gender"]>, "genderMale" | "genderFemale" | "genderSecret"> = {
  male: "genderMale",
  female: "genderFemale",
  secret: "genderSecret",
};

export interface MemberListProps {
  members: MemberView[];
  /** 查看者（actor）在工作空间中的角色：配合行内角色算可任命选项。 */
  actorRole: WorkspaceRole;
  /** guest 成员的项目白名单（已解析为项目名，按项目名排序）。 */
  guestProjectNames: Record<string, string[]>;
  /** 工作空间全部项目：guest 白名单选择器选项。 */
  projectOptions: GuestProjectOption[];
  /** 传入工作空间 slug 且有对应权限时，渲染操作列。 */
  workspaceSlug?: string;
  /** owner/admin 可更改角色；member 只读。 */
  canChangeRole?: boolean;
  /** owner/admin 可移除成员。 */
  canRemoveMember?: boolean;
  /** 当前登录用户：自己所在行不显示移除按钮（避免自移除后落到 404）。 */
  currentUserId?: string;
}

/**
 * 工作空间成员列表（server 组件）。
 *
 * 只读展示角色与游客项目白名单；owner/admin 额外看到行内「更改角色」
 * （可选项按角色任命边界裁剪）与「移除」按钮，写操作在 client 组件内
 * 二次确认并调用 server action。
 */
export async function MemberList({
  members,
  actorRole,
  guestProjectNames,
  projectOptions,
  workspaceSlug,
  canChangeRole = false,
  canRemoveMember = false,
  currentUserId,
}: MemberListProps) {
  const t = await getTranslations("teams");
  const actionWorkspaceSlug = canChangeRole || canRemoveMember ? workspaceSlug : undefined;
  const showActions = actionWorkspaceSlug !== undefined;

  return (
    // 窄屏（375px）沿用仓库既有的「卡内横滚」模式：成员 / UID / 资料 / 加入时间
    // 等列在卡片内横向滚动，页面本身不横向溢出。
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="text-left text-[var(--ink-400)]">
            <th className="pb-2 font-medium">{t("colMember")}</th>
            <th className="pb-2 font-medium">{t("colRole")}</th>
            <th className="whitespace-nowrap pb-2 font-medium">{t("guestProjectsLabel")}</th>
            <th className="whitespace-nowrap pb-2 font-medium">{t("memberGender")}</th>
            <th className="whitespace-nowrap pb-2 font-medium">{t("memberEmail")}</th>
            <th className="whitespace-nowrap pb-2 font-medium">{t("memberPhone")}</th>
            <th className="whitespace-nowrap pb-2 font-medium">{t("colJoinedAt")}</th>
            {showActions ? <th className="pb-2 text-right font-medium">{t("colActions")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {members.map(({ membership, user }) => {
            const roleVariant = ROLE_VARIANTS[membership.role];
            // 角色任命边界（设计 §2.1）：owner 行不可改；admin 不能动 owner /
            // 其他 admin，也不能把人提为 admin——不在边界内就不渲染控件。
            const assignableRoles = ASSIGNABLE_ROLES.filter((role) =>
              canManageRoleChange(actorRole, membership.role, role),
            );
            const guestProjects = guestProjectNames[user.id] ?? [];

            return (
              <tr key={membership.id} className="border-t border-[var(--border-subtle)]">
                <td className="py-2.5">
                  <span className="flex items-center gap-2.5">
                    <UserAvatar userId={user.id} name={displayName(user)} />
                    <span className="font-medium text-[var(--ink-900)]">{displayName(user)}</span>
                    <span className="font-mono text-[12px] text-[var(--ink-400)]">{user.uid}</span>
                  </span>
                </td>
                <td className="py-2.5">
                  <Badge
                    variant={roleVariant}
                    className="rounded-[var(--radius-pill)] px-2 py-0 text-[12px] font-medium leading-5"
                  >
                    {t(ROLE_KEYS[membership.role])}
                  </Badge>
                </td>
                <td className="py-2.5 text-[var(--ink-500)]">
                  {membership.role === "guest" && guestProjects.length > 0
                    ? guestProjects.join("、")
                    : "—"}
                </td>
                <td className="whitespace-nowrap py-2.5 text-[var(--ink-500)]">
                  {user.gender ? t(GENDER_KEYS[user.gender]) : "—"}
                </td>
                <td className="whitespace-nowrap py-2.5 text-[var(--ink-500)]">{user.email ?? "—"}</td>
                <td className="whitespace-nowrap py-2.5 text-[var(--ink-500)]">{user.phone ?? "—"}</td>
                <td className="whitespace-nowrap py-2.5 text-[var(--ink-500)]">{formatTaskTimestamp(membership.joinedAt)}</td>
                {showActions ? (
                  <td className="py-2.5 text-right">
                    <span className="flex items-center justify-end gap-1.5">
                      {actionWorkspaceSlug && assignableRoles.length > 0 ? (
                        <MemberRoleControl
                          workspaceSlug={actionWorkspaceSlug}
                          userId={user.id}
                          userName={displayName(user)}
                          currentRole={membership.role}
                          assignableRoles={assignableRoles}
                          projectOptions={projectOptions}
                        />
                      ) : null}
                      {canRemoveMember &&
                      actionWorkspaceSlug &&
                      membership.role !== "owner" &&
                      membership.userId !== currentUserId ? (
                        <RemoveMemberButton
                          workspaceSlug={actionWorkspaceSlug}
                          targetUserId={user.id}
                          targetName={displayName(user)}
                        />
                      ) : null}
                    </span>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
