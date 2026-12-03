"use client";

import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/shadcn/button";
import { formatTaskTimestamp } from "@/lib/date-display";
import type { ApiKeyView } from "@open-doing/core/features/mcp/api-keys";

import { generateApiKeyAction, revokeApiKeyAction } from "../actions";

interface CreatedKey {
  key: string;
  config: string;
  jsonConfig: string;
  copiedKey: boolean;
  copiedConfig: boolean;
  copiedJson: boolean;
}

function buildMcpConfig(origin: string, key: string): string {
  return `claude mcp add --transport http open-doing ${origin}/mcp --header "Authorization: Bearer ${key}"`;
}

function buildMcpJsonConfig(origin: string, key: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "open-doing": {
          type: "http",
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2,
  );
}

export function ApiKeyCard({
  keys,
  mcpOrigin,
}: {
  keys: ApiKeyView[];
  // WHY: dev 下 web(:3000) 与 mcp(:3001) 不同源，由 RSC 用 MCP_PUBLIC_ORIGIN
  // 覆盖；未设置时回退当前站点源（生产反代同域即正确）。
  mcpOrigin?: string;
}) {
  const t = useTranslations("settings.apiAccess");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const [creating, startCreating] = useTransition();
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyView | null>(null);
  const [revoking, setRevoking] = useState(false);

  function handleGenerate() {
    startCreating(async () => {
      const result = await generateApiKeyAction();
      if (!result.ok) {
        toast.error(result.errors.form ?? t("createFailed"));
        return;
      }
      const origin = mcpOrigin || window.location.origin;
      setCreated({
        key: result.data.key,
        config: buildMcpConfig(origin, result.data.key),
        jsonConfig: buildMcpJsonConfig(origin, result.data.key),
        copiedKey: false,
        copiedConfig: false,
        copiedJson: false,
      });
      router.refresh();
    });
  }

  async function copyText(
    text: string,
    mark: "copiedKey" | "copiedConfig" | "copiedJson",
  ) {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("copied"));
      const next = { ...created, [mark]: true };
      // WHY: 明文只在一次性展示态存活；三处都复制（或手动关闭）后立即离场，
      // 绝不落进列表 state。
      setCreated(
        next.copiedKey && next.copiedConfig && next.copiedJson ? null : next,
      );
    } catch {
      toast.error(tCommon("copyFailed"));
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
    <div>
      <Button
        onClick={handleGenerate}
        disabled={creating}
        data-testid="settings-api-key-generate"
        className="mb-3"
      >
        {creating ? (
          <Loader2Icon className="animate-spin" aria-hidden="true" />
        ) : null}
        {creating ? t("generating") : t("generate")}
      </Button>

      {created ? (
        <div
          className="mb-4 rounded-[var(--radius-8)] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-3"
          data-testid="settings-api-key-created"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--ink-900)]">
              {t("keyLabel")}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={tCommon("close")}
              onClick={() => setCreated(null)}
            >
              {tCommon("close")}
            </Button>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-[var(--ink-900)]">
              {created.key}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyText(created.key, "copiedKey")}
            >
              {t("copyKey")}
            </Button>
          </div>
          <div className="mt-3 flex items-start gap-2">
            <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[12px] text-[var(--ink-500)]">
              {created.config}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyText(created.config, "copiedConfig")}
            >
              {t("copyConfig")}
            </Button>
          </div>
          <div className="mt-3 flex items-start gap-2">
            <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[12px] text-[var(--ink-500)]">
              {created.jsonConfig}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyText(created.jsonConfig, "copiedJson")}
            >
              {t("copyJson")}
            </Button>
          </div>
        </div>
      ) : null}

      {keys.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <ul className="divide-y divide-[var(--border-default)]">
          {keys.map((key) => (
            <li
              key={key.id}
              className="flex items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <div className="truncate font-mono text-[13px] font-semibold text-[var(--ink-900)]">
                  {key.keyPrefix}
                  {key.name ? (
                    <span className="ml-2 font-sans font-normal text-[var(--ink-500)]">
                      {key.name}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-[12px] text-[color:var(--color-text-muted)]">
                  {t("createdAtLabel")} {formatTaskTimestamp(key.createdAt)}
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
          ))}
        </ul>
      )}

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
