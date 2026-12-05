"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
import { MCP_TOOL_MANIFEST } from "../tools-manifest";
import { buildClientConfig, type ClientTab } from "./client-config";
import { GenerateTokenDialog } from "./GenerateTokenDialog";

export interface McpIntegrationPanelProps {
  keys: ApiKeyView[];
  teams: { id: string; name: string }[];
  /** 配置模板 origin——RSC 解析（MCP_PUBLIC_ORIGIN ?? 请求 host），客户端不读 window。 */
  mcpOrigin: string;
  mcpEnabled: boolean;
}

const SCOPE_LABEL_KEYS = {
  read: "scopeRead",
  task_write: "scopeTaskWrite",
  project_admin: "scopeProjectAdmin",
} as const satisfies Record<McpScope, string>;

const CLIENT_TABS: readonly {
  value: ClientTab;
  labelKey:
    | "tabClaudeCode"
    | "tabWorkbuddy"
    | "tabCursor"
    | "tabClaudeDesktop"
    | "tabGeneric";
  fileKey?: "fileClaudeCode" | "fileCursor" | "fileClaudeDesktop";
}[] = [
  { value: "claude-code", labelKey: "tabClaudeCode", fileKey: "fileClaudeCode" },
  { value: "workbuddy", labelKey: "tabWorkbuddy" },
  { value: "cursor", labelKey: "tabCursor", fileKey: "fileCursor" },
  {
    value: "claude-desktop",
    labelKey: "tabClaudeDesktop",
    fileKey: "fileClaudeDesktop",
  },
  { value: "generic", labelKey: "tabGeneric" },
];

// WHY: formatTaskTimestamp 的 en-CA 输出以 Asia/Shanghai 口径的 YYYY-MM-DD
// 开头，取前 10 位即日期部分，不另引 formatter。
function formatDateOnly(value: Date): string {
  return formatTaskTimestamp(value).slice(0, 10);
}

/**
 * MCP 集成页交互层（区块 A：token 列表 + 熔断开关 + 生成弹窗；区块 B：
 * 四 tab 客户端配置 + 填充 Token 下拉；区块 C：7 工具能力清单）。
 *
 * 开关与吊销均乐观更新 + 失败回滚，成功后 `router.refresh()` 让 RSC 重新
 * 取数；props → state 走渲染期同步（与 ReminderToggleList 同款），刷新后
 * 服务端值与本地态对齐。`sessionKeys` 只存组件内存（刷新/导航即失），
 * 生成后在区块 A 渲染一次性揭示卡（完整密钥 + 复制 + 关闭）；区块 B 只发
 * `YOUR_TOKEN` 占位模板、不含明文，无需按 token 切换。
 */
export function McpIntegrationPanel({
  keys,
  teams,
  mcpOrigin,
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
  const [sessionKeys, setSessionKeys] = useState<
    { id: string; key: string }[]
  >([]);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [clientTab, setClientTab] = useState<ClientTab>("workbuddy");
  const blockARef = useRef<HTMLElement>(null);

  // WHY: 模板无状态——origin 由 RSC 解析，SSR 与客户端渲染同一值，无需
  // window 回退。
  const config = buildClientConfig(clientTab, mcpOrigin);
  const activeFileKey = CLIENT_TABS.find(
    (tab) => tab.value === clientTab,
  )?.fileKey;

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
      setEnabled(result.data.enabled);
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
      // WHY: 吊销后该明文即刻失效——从会话内存剔除，对应揭示卡随之消失。
      setSessionKeys((prev) =>
        prev.filter((sessionKey) => sessionKey.id !== pendingRevoke.id),
      );
      setPendingRevoke(null);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setRevoking(false);
    }
  }

  function handleGenerated(sessionKey: { id: string; key: string }) {
    setSessionKeys((prev) => [sessionKey, ...prev]);
    // WHY: 生成成功后滚动到区块 A 的一次性揭示卡——明文在那里，不在配置区。
    blockARef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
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

      <section ref={blockARef} className={`${CARD_SHELL} p-5`}>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--ink-900)]">
            {t("blockATitle")}
          </h2>
          {teams.length === 0 ? (
            <span
              className="text-[12px] text-[color:var(--color-text-muted)]"
              data-testid="mcp-no-teams-hint"
            >
              {t("noTeamsHint")}{" "}
              <Link
                href="/teams/new"
                className="font-medium text-[var(--purple-600)] underline-offset-2 hover:underline"
              >
                {t("noTeamsAction")}
              </Link>
            </span>
          ) : null}
          <Button
            size="sm"
            disabled={teams.length === 0}
            onClick={() => setGenerateOpen(true)}
            data-testid="mcp-generate-trigger"
          >
            <PlusIcon className="size-4" aria-hidden="true" />
            {t("generate")}
          </Button>
        </div>

        {sessionKeys.map((sessionKey) => (
          <div
            key={sessionKey.id}
            className="mb-3 rounded-[var(--radius-8)] border border-[var(--purple-600)] bg-[var(--surface-subtle)] p-3"
            data-testid="mcp-key-reveal"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--ink-900)]">
                {t("revealTitle")}
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={tCommon("close")}
                onClick={() =>
                  setSessionKeys((prev) =>
                    prev.filter((item) => item.id !== sessionKey.id),
                  )
                }
              >
                {tCommon("close")}
              </Button>
            </div>
            <code className="block break-all font-mono text-[13px] text-[var(--ink-900)]">
              {sessionKey.key}
            </code>
            <div className="mt-2 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(sessionKey.key);
                    toast.success(t("copied"));
                  } catch {
                    toast.error(tCommon("copyFailed"));
                  }
                }}
                data-testid="mcp-key-copy"
              >
                {t("copyKey")}
              </Button>
            </div>
          </div>
        ))}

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

      <section
        className={`${CARD_SHELL} p-5`}
        data-testid="mcp-client-config"
      >
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--ink-900)]">
            {t("blockBTitle")}
          </h2>
        </div>
        <p className="mb-3 text-[12px] text-[color:var(--color-text-muted)]">
          {t("configTokenHint")}
        </p>

        <div
          role="tablist"
          aria-label={t("blockBTitle")}
          className="mb-3 flex flex-wrap items-center gap-1"
        >
          {CLIENT_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={clientTab === tab.value}
              data-testid={`mcp-tab-${tab.value}`}
              onClick={() => setClientTab(tab.value)}
              className={`cursor-pointer rounded-[var(--radius-pill)] px-3 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)] ${
                clientTab === tab.value
                  ? "bg-[var(--purple-600)] text-[var(--surface-white)]"
                  : "text-[var(--ink-500)] hover:bg-[var(--purple-08)] hover:text-[var(--purple-600)]"
              }`}
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </div>

        <div
          className="overflow-hidden rounded-[var(--radius-8)] border border-[var(--border-default)]"
          data-testid="mcp-config-block"
        >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-2">
              <span className="truncate font-mono text-[12px] text-[var(--ink-500)]">
                {activeFileKey ? t(activeFileKey) : null}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(config);
                    toast.success(t("copied"));
                  } catch {
                    toast.error(tCommon("copyFailed"));
                  }
                }}
                data-testid="mcp-config-copy"
              >
                {t("copy")}
              </Button>
            </div>
            <pre className="max-h-[420px] overflow-auto bg-[var(--ink-900)] p-4 font-mono text-[12.5px] leading-relaxed text-[var(--surface-white)] whitespace-pre-wrap break-all">
              {config}
            </pre>
        </div>
      </section>

      <section className={`${CARD_SHELL} p-5`}>
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[var(--border-default)] pb-3">
          <div className="flex items-center gap-2">
            <svg
              className="h-4.5 w-4.5 text-[var(--purple-600)]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 12h4l3-8 4 16 3-8h4" />
            </svg>
            <h2 className="text-[16px] font-semibold text-[var(--ink-900)]">
              {t("blockCTitle")}
            </h2>
          </div>
          <span className="shrink-0 text-[13px] text-[color:var(--color-text-muted)]">
            {t("blockCCount", { count: MCP_TOOL_MANIFEST.length })}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {MCP_TOOL_MANIFEST.map((tool) => (
            <div
              key={tool.name}
              className="rounded-[var(--radius-8)] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-4"
            >
              <div className="flex items-center gap-2">
                <svg
                  className="h-4 w-4 shrink-0 text-[var(--purple-600)]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M11 4l1.5 4.5L17 10l-4.5 1.5L11 16l-1.5-4.5L5 10l4.5-1.5z" />
                  <path d="M18.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
                </svg>
                <span className="min-w-0 truncate font-mono text-[13.5px] font-semibold text-[var(--ink-900)]">
                  {tool.name}
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] text-[color:var(--color-text-muted)]">
                {t(`toolDesc_${tool.name}`)}
              </p>
            </div>
          ))}
        </div>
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

      <GenerateTokenDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        teams={teams}
        onGenerated={handleGenerated}
      />
    </div>
  );
}
