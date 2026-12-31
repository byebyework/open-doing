import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import { displayName, type WorkspaceRole } from "@open-doing/types";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import dayjs from "dayjs";

import { formatTaskTimestamp } from "@/lib/date-display";
import { SOFT_PANEL_SHELL } from "@/components/ui/card";
import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { Badge } from "@/components/ui/shadcn/badge";
import { requireWorkspaceAccess } from "@/features/workspaces/access";
import {
  can,
  canManageRoleChange,
  canTransferTo,
} from "@open-doing/core/features/workspaces/permissions";
import {
  getDefaultWorkspaceForUser,
  listGuestProjects,
  listMembers,
} from "@open-doing/core/features/workspaces/service";
import { listWorkspaceProjects } from "@open-doing/core/features/projects/service";
import { InviteMemberForm } from "@/features/workspaces/components/InviteMemberForm";
import { MemberList } from "@/features/workspaces/components/MemberList";
import { PrefixWorkspaceForm } from "@/features/workspaces/components/PrefixWorkspaceForm";
import { RenameWorkspaceForm } from "@/features/workspaces/components/RenameWorkspaceForm";
import { RescindInviteButton } from "@/features/workspaces/components/RescindInviteButton";
import { DissolveWorkspaceButton } from "@/features/workspaces/members/components/DissolveWorkspaceButton";
import { LeaveWorkspaceButton } from "@/features/workspaces/members/components/LeaveWorkspaceButton";
import { TransferWorkspaceButton } from "@/features/workspaces/members/components/TransferWorkspaceButton";
import { listPendingSentInvites } from "@/features/workspaces/invites/service";
import { JoinCodeSettings } from "@/features/workspaces/joins/components/JoinCodeSettings";
import { JoinRequestList } from "@/features/workspaces/joins/components/JoinRequestList";
import { getWorkspaceJoinSettings, listWorkspaceJoinRequests } from "@/features/workspaces/joins/service";

/** 可任命角色全集（owner 只能经转让获得，任何角色变更都不产生 owner）。 */
const ASSIGNABLE_ROLES: Exclude<WorkspaceRole, "owner">[] = ["admin", "member", "guest"];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("workspaceSettingsTitle") };
}

/**
 * 工作空间设置页。
 *
 * 所有成员可进：member 仅见只读成员表；owner/admin 额外见邀请区、
 * 角色管理与审批队列。改名/成员管理/危险操作等区块按角色显隐（G-4），
 * 默认工作空间不渲染转让/解散入口；写操作一律在 action 端再校验。
 */
export default async function WorkspaceSettingsPage(
  props: PageProps<"/space/[workspaceSlug]/settings">,
) {
  const { workspaceSlug } = await props.params;
  const t = await getTranslations("teams");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");

  // 工作空间不存在或非成员一律 404，不泄露存在性。
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const canManage = can(membership.role, "workspace:invite");
  const canRemoveMember = can(membership.role, "workspace:remove_member");
  const canChangeRole = can(membership.role, "workspace:change_role");
  const canLeave = can(membership.role, "workspace:leave");
  const canTransfer = can(membership.role, "workspace:transfer");
  const canDissolve = can(membership.role, "workspace:dissolve");

  // guest 仅可看最小视图（工作空间名称 + 退出入口），不加载成员名册与其他管理区块。
  if (membership.role === "guest") {
    return (
      <PageContainer width="medium" className="py-8 min-[861px]:py-10">
        <TopbarBreadcrumb
          ariaLabel={tCommon("breadcrumb")}
          items={[{ label: workspace.name }, { label: tNav("workspaceManagement") }]}
        />
        <PageHeader
          className="mb-8"
          title={workspace.name}
          subtitle={t("settingsSubtitle")}
        />

        {canLeave ? (
          <section className={`${SOFT_PANEL_SHELL} p-5`}>
            <h2 className="mb-2 text-[15px] font-bold text-[var(--status-overdue)]">
              {t("dangerZoneTitle")}
            </h2>
            <div className="flex items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-900)]">
                  {t("leaveTeam")}
                  <HintBadge
                    ariaLabel={t("leaveTeamHintAria")}
                    title={t("leaveTeam")}
                    items={[t("leaveTeamDesc")]}
                  />
                </div>
              </div>
              <div className="flex-none">
                <LeaveWorkspaceButton workspaceSlug={workspace.slug} />
              </div>
            </div>
          </section>
        ) : null}
      </PageContainer>
    );
  }

  const [members, guestProjectsByUser, workspaceProjects] = await Promise.all([
    listMembers(workspace.id),
    listGuestProjects(workspace.id),
    listWorkspaceProjects(workspace.id, user.id),
  ]);
  const pendingSent = canManage ? await listPendingSentInvites(workspace.id) : [];
  // 凭码加入设置与审批队列仅 owner/admin 可见（member 视角不渲染入口）。
  const joinSettings = canManage ? await getWorkspaceJoinSettings(workspace.id) : null;
  const joinRequests = canManage ? await listWorkspaceJoinRequests(workspace.id) : [];

  const projectNameById = new Map(
    workspaceProjects.map((project) => [project.id, project.name]),
  );
  const guestProjectNames: Record<string, string[]> = Object.fromEntries(
    Object.entries(guestProjectsByUser).map(([userId, projectIds]) => [
      userId,
      projectIds
        .map((projectId) => projectNameById.get(projectId))
        .filter((name): name is string => name !== undefined)
        .sort((a, b) => a.localeCompare(b)),
    ]),
  );
  const projectOptions = workspaceProjects.map((project) => ({
    id: project.id,
    name: project.name,
  }));
  // 受让人下拉排除当前 owner（转让给自己由 service 拒绝）。
  const transferCandidates = members
    .filter(({ membership: memberMembership }) => canTransferTo(memberMembership.role))
    .map(({ user: memberUser }) => ({
      userId: memberUser.id,
      name: displayName(memberUser),
      uid: memberUser.uid,
    }));

  // 邀请 / 审批的角色选项按角色任命边界裁剪（admin 不能邀/批 admin）。
  const assignableRoles = ASSIGNABLE_ROLES.filter((role) =>
    canManageRoleChange(membership.role, "member", role),
  );
  // 默认工作空间不渲染转让/解散入口（保护语义与 service 层一致：owner 的
  // default_workspace_id 指向它）。
  const isDefaultWorkspace =
    (await getDefaultWorkspaceForUser(workspace.ownerId))?.id === workspace.id;

  return (
    <PageContainer width="medium" className="py-8 min-[861px]:py-10">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("workspaceManagement") }]}
      />
      <PageHeader
        className="mb-8"
        title={t("settingsHeading")}
        subtitle={t("settingsSubtitle")}
      />

      {canManage ? (
        <section className={`mb-6 ${SOFT_PANEL_SHELL} p-5`}>
          <h2 className="mb-1 text-[15px] font-bold text-[var(--ink-900)]">{t("teamInfoTitle")}</h2>
          <p className="mb-4 text-[13px] text-[var(--ink-400)]">
            {t("createdAtLine", { date: dayjs(workspace.createdAt).format("YYYY-MM-DD") })}
          </p>

          <RenameWorkspaceForm workspaceId={workspace.id} name={workspace.name} />
          <PrefixWorkspaceForm workspaceId={workspace.id} prefix={workspace.prefix} />
        </section>
      ) : null}

      {canManage ? (
        <section className={`mb-6 ${SOFT_PANEL_SHELL} p-5`}>
          <div className="mb-4 flex items-center gap-2">
            <h2 className="text-[15px] font-bold text-[var(--ink-900)]">{t("inviteMembersTitle")}</h2>
            <HintBadge
              ariaLabel={t("inviteMembersHintAria")}
              title={t("inviteMembersTitle")}
              items={[t("inviteMembersHint")]}
            />
          </div>

          <InviteMemberForm
            workspaceId={workspace.id}
            assignableRoles={assignableRoles}
            projectOptions={projectOptions}
          />

          <div className="mt-5">
            <div data-testid="invite-pending-heading" className="mb-2 text-[13px] font-semibold text-[var(--ink-900)]">
              {t("sentPendingHeading", { count: pendingSent.length })}
            </div>
            {pendingSent.map(({ invite, invitee }) => (
              // 窄屏（375px）允许换行：标签 / 头像 / 用户名 / UID / 时间 / 撤销
              // 一行放不下时折行，而不是把页面撑出横向滚动。
              <div
                key={invite.id}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-subtle)] py-2.5 first:border-t-0"
              >
                <Badge
                  variant="info"
                  className="rounded-[var(--radius-pill)] px-2 py-0 text-[12px] font-medium leading-5"
                >
                  {t("pendingTag")}
                </Badge>
                <UserAvatar userId={invitee.id} name={displayName(invitee)} />
                <span className="text-[13px] font-medium text-[var(--ink-900)]">{displayName(invitee)}</span>
                <span className="font-mono text-[12px] text-[var(--ink-400)]">{invitee.uid}</span>
                <span className="ml-auto text-[12px] text-[var(--ink-400)]">
                  {t("sentAtLine", { time: formatTaskTimestamp(invite.createdAt) })}
                </span>
                <RescindInviteButton inviteId={invite.id} workspaceId={workspace.id} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {canManage && joinSettings ? (
        <section className={`mb-6 ${SOFT_PANEL_SHELL} p-5`}>
          <div className="mb-4 flex items-center gap-2">
            <h2 className="text-[15px] font-bold text-[var(--ink-900)]">{t("joinByCode")}</h2>
            <HintBadge
              ariaLabel={t("joinCodeSectionHintAria")}
              title={t("joinByCode")}
              items={[t("joinCodeSectionHint")]}
            />
          </div>

          <JoinCodeSettings
            workspaceId={workspace.id}
            joinCode={joinSettings.joinCode}
            joinCodeEnabled={joinSettings.joinCodeEnabled}
          />
        </section>
      ) : null}

      {canManage ? (
        <section className={`mb-6 ${SOFT_PANEL_SHELL} p-5`}>
          <h2 className="mb-4 text-[15px] font-bold text-[var(--ink-900)]">
            {t("joinRequestsHeading", { count: joinRequests.length })}
          </h2>

          <JoinRequestList
            workspaceId={workspace.id}
            requests={joinRequests}
            assignableRoles={assignableRoles}
            projectOptions={projectOptions}
          />
        </section>
      ) : null}

      <section className={`${SOFT_PANEL_SHELL} p-5`}>
        <h2 className="mb-4 text-[15px] font-bold text-[var(--ink-900)]">{t("membersHeading", { count: members.length })}</h2>
        <MemberList
          members={members}
          actorRole={membership.role}
          guestProjectNames={guestProjectNames}
          projectOptions={projectOptions}
          workspaceSlug={workspace.slug}
          canChangeRole={canChangeRole}
          canRemoveMember={canRemoveMember}
          currentUserId={user.id}
        />
      </section>

      <section className={`mt-6 ${SOFT_PANEL_SHELL} p-5`}>
        <h2 className="mb-2 text-[15px] font-bold text-[var(--status-overdue)]">{t("dangerZoneTitle")}</h2>

        {canLeave ? (
          <div className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-900)]">
                {t("leaveTeam")}
                <HintBadge
                  ariaLabel={t("leaveTeamHintAria")}
                  title={t("leaveTeam")}
                  items={[t("leaveTeamDesc")]}
                />
              </div>
            </div>
            <div className="flex-none">
              <LeaveWorkspaceButton workspaceSlug={workspace.slug} />
            </div>
          </div>
        ) : null}

        {canTransfer && !isDefaultWorkspace ? (
          <div className={canLeave ? "flex items-center gap-4 border-t border-[var(--border-subtle)] py-3" : "flex items-center gap-4 py-3"}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-900)]">
                {t("transferTeam")}
                <HintBadge
                  ariaLabel={t("transferTeamHintAria")}
                  title={t("transferTeam")}
                  items={[t("transferTeamDesc")]}
                />
              </div>
            </div>
            <div className="flex-none">
              <TransferWorkspaceButton workspaceSlug={workspace.slug} candidates={transferCandidates} />
            </div>
          </div>
        ) : null}

        {canDissolve && !isDefaultWorkspace ? (
          <div className="flex items-center gap-4 border-t border-[var(--border-subtle)] py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-900)]">
                {t("dissolveTeam")}
                <HintBadge
                  ariaLabel={t("dissolveTeamHintAria")}
                  title={t("dissolveTeam")}
                  items={[t("dissolveTeamDesc")]}
                />
              </div>
            </div>
            <div className="flex-none">
              <DissolveWorkspaceButton workspaceSlug={workspace.slug} workspaceName={workspace.name} />
            </div>
          </div>
        ) : null}
      </section>
    </PageContainer>
  );
}
