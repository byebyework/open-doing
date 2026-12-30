import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { McpIntegrationPanel } from "@/features/mcp/components/McpIntegrationPanel";
import { listApiKeys } from "@open-doing/core/features/mcp/api-keys";
import { listWorkspacesForUser } from "@open-doing/core/features/workspaces/service";
import { getMcpEnabled } from "@open-doing/core/features/users/service";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("mcpPage");

  return { title: t("title") };
}

/**
 * MCP 集成页（RSC）：账号级 token 列表 + 熔断开关，交互下沉
 * `McpIntegrationPanel`。页面不读空间上下文——绑定工作空间在生成弹窗内
 * 由用户显式选择。配置模板的 origin 在服务端解析（MCP_PUBLIC_ORIGIN
 * 优先，回退请求 host），客户端组件因此无需触碰 window 即可 SSR。
 */
export default async function McpIntegrationPage() {
  const user = await requireUser();
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const [keys, workspaces, mcpEnabled, requestHeaders] = await Promise.all([
    listApiKeys(user.id),
    listWorkspacesForUser(user.id),
    getMcpEnabled(user.id),
    headers(),
  ]);
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  const proto = requestHeaders.get("x-forwarded-proto") ?? "http";
  const mcpOrigin =
    process.env.MCP_PUBLIC_ORIGIN ?? (host ? `${proto}://${host}` : "");

  return (
    <PageContainer width="medium">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: tNav("mcpIntegration") }]}
      />
      <McpIntegrationPanel
        keys={keys}
        workspaces={workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name }))}
        mcpOrigin={mcpOrigin}
        mcpEnabled={mcpEnabled}
      />
    </PageContainer>
  );
}
