import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { McpIntegrationPanel } from "@/features/mcp/components/McpIntegrationPanel";
import { listApiKeys } from "@open-doing/core/features/mcp/api-keys";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import { getMcpEnabled } from "@open-doing/core/features/users/service";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("mcpPage");

  return { title: t("title") };
}

/**
 * MCP 集成页（RSC）：账号级 token 列表 + 熔断开关，交互下沉
 * `McpIntegrationPanel`。页面不读空间上下文——绑定团队在生成弹窗内
 * 由用户显式选择（团队列表由本 RSC 传入，项目选项按需经 Server
 * Action 拉取）。
 */
export default async function McpIntegrationPage() {
  const user = await requireUser();
  const [keys, teams, mcpEnabled] = await Promise.all([
    listApiKeys(user.id),
    listTeamsForUser(user.id),
    getMcpEnabled(user.id),
  ]);

  return (
    <div className="mx-auto w-full min-w-0 max-w-[820px]">
      <McpIntegrationPanel
        keys={keys}
        teams={teams.map((team) => ({ id: team.id, name: team.name }))}
        mcpOrigin={process.env.MCP_PUBLIC_ORIGIN}
        mcpEnabled={mcpEnabled}
      />
    </div>
  );
}
