"use client";

import { displayName } from "@open-doing/types";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import type { WorkspaceRole } from "@open-doing/types";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { Badge } from "@/components/ui/shadcn/badge";
import { Button } from "@/components/ui/shadcn/button";
import { Label } from "@/components/ui/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";
import { formatTaskTimestamp } from "@/lib/date-display";

import { approveJoinRequestAction, declineJoinRequestAction } from "../actions";
import { GuestProjectPicker, type GuestProjectOption } from "../../components/GuestProjectPicker";
import type { WorkspaceJoinRequestView } from "../service";

/** 角色 -> i18n 文案 key（owner 只能经转让获得，不进选项）。 */
const ROLE_KEYS: Record<Exclude<WorkspaceRole, "owner">, "roleAdmin" | "roleMember" | "roleGuest"> = {
  admin: "roleAdmin",
  member: "roleMember",
  guest: "roleGuest",
};

/** 已处理申请的结果 badge 文案 key（与 /invites「我的加入申请」复用同一套 key 与配色）。 */
const RESULT_KEYS = {
  approved: "tagApproved",
  declined: "tagNotApproved",
  cancelled: "tagCancelled",
} as const;

/** 结果 badge 变体（与 /invites 复用；变体取 tokens.css 状态色组，语言无关）。 */
const RESULT_VARIANTS = {
  approved: "success",
  declined: "neutral",
  cancelled: "neutral",
} as const;

export interface JoinRequestListProps {
  workspaceId: string;
  /** 工作空间全部加入申请（全状态，createdAt 升序）。 */
  requests: WorkspaceJoinRequestView[];
  /** 服务端按角色任命边界算好的可批准角色（admin 不能批 admin）。 */
  assignableRoles: Exclude<WorkspaceRole, "owner">[];
  /** 工作空间全部项目：批准角色为 guest 时必选至少一个。 */
  projectOptions: GuestProjectOption[];
}

/**
 * 加入申请队列（客户端交互层）：待处理逐条通过/拒绝，已处理只读展示结果。
 *
 * 「通过」先在弹窗内定角色（默认 member），选 guest 时必须勾选白名单项目，
 * 再调 action；「拒绝」走 ConfirmModal 二次确认。同一时刻只允许一条申请
 * 在提交中，其余按钮禁用，避免重复/并发提交。
 */
export function JoinRequestList({
  workspaceId,
  requests,
  assignableRoles,
  projectOptions,
}: JoinRequestListProps) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [declining, setDeclining] = useState<WorkspaceJoinRequestView | null>(null);
  const [approving, setApproving] = useState<WorkspaceJoinRequestView | null>(null);
  const [role, setRole] = useState<Exclude<WorkspaceRole, "owner">>("member");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [approveError, setApproveError] = useState<string | null>(null);

  const pending = requests.filter(({ request }) => request.status === "pending");
  const processed = requests.filter(({ request }) => request.status !== "pending");
  const busy = submittingId !== null;

  function openApprove(view: WorkspaceJoinRequestView) {
    setApproving(view);
    setRole(assignableRoles.includes("member") ? "member" : assignableRoles[0]!);
    setProjectIds([]);
    setApproveError(null);
  }

  async function decline(requestId: string) {
    setSubmittingId(requestId);

    try {
      const result = await declineJoinRequestAction({ requestId });

      if (!result.ok) {
        toast.error(result.errors.form ?? t("declineFailedUi"));
        return;
      }

      toast.success(t("declineDone"));
      setDeclining(null);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setSubmittingId(null);
    }
  }

  async function approve(requestId: string) {
    if (role === "guest" && projectIds.length === 0) {
      setApproveError(t("guestProjectsRequired"));
      return;
    }

    setSubmittingId(requestId);

    try {
      const result = await approveJoinRequestAction({
        requestId,
        role,
        projectIds: role === "guest" ? projectIds : undefined,
      });

      if (!result.ok) {
        toast.error(
          result.errors.projectIds ?? result.errors.form ?? t("approveFailedUi"),
        );
        return;
      }

      toast.success(t("approveDone"));
      setApproving(null);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <div className="min-w-0">
      {pending.length === 0 ? (
        <p className="text-[13px] text-[var(--ink-400)]">{t("noPendingJoinRequests")}</p>
      ) : (
        pending.map(({ request, user }) => (
          // 窄屏（375px）允许换行：头像 / 用户名 / UID / 时间 / 操作折行，
          // 而不是把页面撑出横向滚动。
          <div
            key={`${workspaceId}:${request.id}`}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-subtle)] py-2.5 first:border-t-0"
          >
            <UserAvatar userId={user.id} name={displayName(user)} />
            <span className="max-w-[180px] truncate text-[13px] font-medium text-[var(--ink-900)]">
              {displayName(user)}
            </span>
            <span className="max-w-[160px] truncate font-mono text-[12px] text-[var(--ink-400)]">
              {user.uid}
            </span>
            <span className="ml-auto text-[12px] text-[var(--ink-400)]">
              {t("requestedAtSuffix", { time: formatTaskTimestamp(request.createdAt) })}
            </span>
            <span className="flex flex-none items-center gap-1.5">
              <Button
                size="sm"
                disabled={busy && submittingId !== request.id}
                aria-label={t("approveAria", { name: displayName(user) })}
                data-testid={`join-approve-button-${request.id}`}
                onClick={() => openApprove({ request, user })}
              >
                {submittingId === request.id ? (
                  <Loader2Icon className="animate-spin" aria-hidden="true" />
                ) : null}
                {t("approve")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={busy}
                aria-label={t("declineAria", { name: displayName(user) })}
                onClick={() => setDeclining({ request, user })}
              >
                {t("decline")}
              </Button>
            </span>
          </div>
        ))
      )}

      {processed.map(({ request, user }) => {
        const resultKey =
          RESULT_KEYS[request.status as keyof typeof RESULT_KEYS];
        const resultVariant =
          RESULT_VARIANTS[request.status as keyof typeof RESULT_VARIANTS];
        const time = request.respondedAt ?? request.createdAt;

        return (
          <div
            key={`${workspaceId}:${request.id}`}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-subtle)] py-2.5"
          >
            <Badge
              variant={resultVariant}
              className="rounded-[var(--radius-pill)] px-2 py-0 text-[12px] font-medium leading-5"
            >
              {t(resultKey)}
            </Badge>
            <UserAvatar userId={user.id} name={displayName(user)} />
            <span className="max-w-[180px] truncate text-[13px] font-medium text-[var(--ink-900)]">
              {displayName(user)}
            </span>
            <span className="max-w-[160px] truncate font-mono text-[12px] text-[var(--ink-400)]">
              {user.uid}
            </span>
            <span className="ml-auto text-[12px] text-[var(--ink-400)]">
              {formatTaskTimestamp(time)}
            </span>
          </div>
        );
      })}

      <ConfirmModal
        open={approving !== null}
        title={t("approveJoinTitle")}
        content={
          <div>
            <p className="mb-3 text-[13px] text-[var(--ink-500)]">
              {approving ? t("approveJoinIntro", { name: displayName(approving.user) }) : null}
            </p>
            <div className="mb-4 flex flex-col gap-2">
              <Label htmlFor="join-approve-role">{t("roleLabel")}</Label>
              <Select
                value={role}
                onValueChange={(next) => {
                  setRole(next as Exclude<WorkspaceRole, "owner">);
                  setApproveError(null);
                }}
              >
                <SelectTrigger
                  id="join-approve-role"
                  className="w-full"
                  aria-label={t("roleLabel")}
                  data-testid="join-approve-role-select"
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
                    setApproveError(null);
                  }}
                  invalid={approveError !== null}
                  disabled={submittingId !== null}
                />
              </div>
            ) : null}

            {approveError ? (
              <p role="alert" className="mt-3 text-[13px] text-[var(--error)]">
                {approveError}
              </p>
            ) : null}
          </div>
        }
        confirmText={t("approve")}
        loading={approving !== null && submittingId === approving.request.id}
        okButtonProps={{ "data-testid": "join-approve-confirm-button" }}
        onConfirm={() => {
          if (approving) void approve(approving.request.id);
        }}
        onCancel={() => setApproving(null)}
      />

      <ConfirmModal
        open={declining !== null}
        title={t("declineJoinTitle")}
        content={
          declining
            ? t("declineJoinConfirm", { name: displayName(declining.user) })
            : null
        }
        confirmText={t("decline")}
        danger
        loading={declining !== null && submittingId === declining.request.id}
        onConfirm={() => {
          if (declining) void decline(declining.request.id);
        }}
        onCancel={() => setDeclining(null)}
      />
    </div>
  );
}
