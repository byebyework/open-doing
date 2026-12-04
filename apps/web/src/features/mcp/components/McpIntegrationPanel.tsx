"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { CARD_SHELL } from "@/components/ui/card";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/shadcn/badge";
import { Button } from "@/components/ui/shadcn/button";
import { Switch } from "@/components/ui/shadcn/switch";
import { formatTaskTimestamp } from "@/lib/date-display";
import type { ApiKeyView } from "@open-doing/core/features/mcp/api-keys";
import type { McpScope } from "@open-doing/core/features/mcp/tool-scope";

import { revokeApiKeyAction, toggleMcpEnabledAction } from "../actions";

export interface McpIntegrationPanelProps {
  keys: ApiKeyView[];
  teams: { slug: string; name: string }[];
  spaceRef: string; // "personal" | team slug（ambient 上下文）
  mcpOrigin?: string;
  mcpEnabled: boolean;
}

const SCOPE_LABEL_KEYS = {
  read: "scopeRead",
  task_write: "scopeTaskWrite",
  project_admin: "scopeProjectAdmin",
} as const satisfies Record<McpScope, string>;

// WHY: formatTaskTimestamp 的 en-CA 输出以 Asia/Shanghai 口径的 YYYY-MM-DD
// 开头，取前 10 位即日期部分，不另引 formatter。
function formatDateOnly(value: Date): string {
  return formatTaskTimestamp(value).slice(0, 10);
}

/**
 * MCP 集成页交互层（区块 A：token 列表 + 熔断开关）。
 *
 * 开关与吊销均乐观更新 + 失败回滚，成功后 `router.refresh()` 让 RSC 重新
 * 取数；props → state 走渲染期同步（与 ReminderToggleList 同款），刷新后
 * 服务端值与本地态对齐。区块 B/C 与生成弹窗由后续任务扩展本组件。
 */
export function McpIntegrationPanel({
  keys,
  mcpEnabled,
}: McpIntegrationPanelProps) {
  const t = useTranslations("mcpPage");
  const tCommon = useTranslations("common");
  const router = useRouter();
  // WHY: React Compiler 要求 render 纯净，`Date.now()` 只能在挂载期取一次；
  // 过期判定按天粒度，页面会话内的时钟漂移可忽略（刷新/重进会重新挂载）。
  const [now] = useState(() => Date.now());
  const [enabled, setEnabled] = useState(mcpEnabled);
  const [syncedEnabled, setSyncedEnabled] = useState(mcpEnabled);
  const [toggling, setToggling] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyView | null>(null);
  const [revoking, setRevoking] = useState(false);

  if (mcpEnabled !== syncedEnabled) {
    setSyncedEnabled(mcpEnabled);
    setEnabled(mcpEnabled);
  }

  async function handleToggle(checked: boolean) {
    const previous = enabled;
    setEnabled(checked);
    setToggling(true);
    try {
      const result = await toggleMcpEnabledAction();
      if (!result.ok) {
        toast.error(result.errors.form ?? t("toggleFailed"));
        setEnabled(previous);
        return;
      }
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
      setEnabled(previous);
    } finally {
      setToggling(false);
    }
  }

  async function handleRevoke() {
    if (!pendingRevoke) return;
    setRevoking(true);
    try {
      const result = await revokeApiKeyAction(pendingRevoke.id);
      if (!result.ok) {
        toast.error(result.errors.form ?? t("revokeFailed"));
        return;
      }
      setPendingRevoke(null);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {t("title")}
            <Badge variant={enabled ? "success" : "neutral"}>
              {enabled ? t("statusOn") : t("statusOff")}
            </Badge>
          </span>
        }
        subtitle={t("caption")}
        actions={
          <Switch
            data-testid="mcp-enabled-switch"
            aria-label={t("toggleAria")}
            checked={enabled}
            disabled={toggling}
            onCheckedChange={(checked) => void handleToggle(checked)}
          />
        }
      />

      <section className={`${CARD_SHELL} p-5`}>
        <div className="mb-2 flex items-center gap-3">
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--ink-900)]">
            {t("blockATitle")}
          </h2>
        </div>

        {keys.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : (
          <ul className="divide-y divide-[var(--border-default)]">
            {keys.map((key) => {
              const expired =
                key.expiresAt !== null && key.expiresAt.getTime() <= now;
              const scopeLabels = key.scopes
                .map((scope) => t(SCOPE_LABEL_KEYS[scope]))
                .join(" · ");

              return (
                <li
                  key={key.id}
                  className="flex items-start justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {key.name ? (
                        <span className="truncate text-[13px] font-semibold text-[var(--ink-900)]">
                          {key.name}
                        </span>
                      ) : null}
                      <span className="font-mono text-[12.5px] text-[var(--ink-500)]">
                        {key.keyPrefix}****
                      </span>
                      <Badge variant="outline">{key.teamName}</Badge>
                      {scopeLabels ? (
                        <Badge variant="info">{scopeLabels}</Badge>
                      ) : null}
                      <Badge variant="neutral">
                        {key.projectIds === null
                          ? t("projectsAll")
                          : t("projectsCount", { count: key.projectIds.length })}
                      </Badge>
                      <Badge variant={expired ? "warning" : "success"}>
                        {expired ? t("statusExpired") : t("statusActive")}
                      </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-[12px] text-[color:var(--color-text-muted)]">
                      <span>
                        {t("lastUsedLabel")}{" "}
                        {key.lastUsedAt
                          ? formatTaskTimestamp(key.lastUsedAt)
                          : t("lastUsedNever")}
                      </span>
                      <span>
                        {t("expiresLabel")}{" "}
                        {key.expiresAt
                          ? formatDateOnly(key.expiresAt)
                          : t("expiresPermanent")}
                      </span>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingRevoke(key)}
                  >
                    {t("revoke")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmModal
        open={pendingRevoke !== null}
        title={t("revokeConfirmTitle")}
        content={t("revokeConfirmDescription")}
        confirmText={t("revoke")}
        danger
        loading={revoking}
        onConfirm={handleRevoke}
        onCancel={() => setPendingRevoke(null)}
      />
    </div>
  );
}
