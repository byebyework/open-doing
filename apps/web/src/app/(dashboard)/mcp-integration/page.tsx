import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { McpIntegrationPanel } from "@/features/mcp/components/McpIntegrationPanel";
import { listApiKeys } from "@open-doing/core/features/mcp/api-keys";
import { getTeamProjectListWithStats } from "@open-doing/core/features/projects/service";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import { getMcpEnabled } from "@open-doing/core/features/users/service";
import { resolveAmbientSpaceRef } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("mcpPage");

  return { title: t("title") };
}

/**
 * MCP 集成页（RSC）：账号级 token 列表 + 熔断开关，交互下沉
 * `McpIntegrationPanel`。空间上下文由侧栏链接的 `?space=` 携带，经
 * `resolveAmbientSpaceRef` 白名单校验（伪造 slug 落回 personal）。
 * 团队项目列表由 RSC 预取（client 不直调 service），personal 时为空。
 */
export default async function McpIntegrationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const [keys, teams, mcpEnabled] = await Promise.all([
    listApiKeys(user.id),
    listTeamsForUser(user.id),
    getMcpEnabled(user.id),
  ]);
  const params = await searchParams;
  const spaceRef =
    resolveAmbientSpaceRef(
      typeof params.space === "string" ? params.space : null,
      teams.map((team) => team.slug),
    ) ?? "personal";
  const ambientTeam =
    spaceRef === "personal"
      ? null
      : (teams.find((team) => team.slug === spaceRef) ?? null);
  const teamProjects = ambientTeam
    ? (
        await getTeamProjectListWithStats(ambientTeam.id, todayInShanghai())
      ).map((item) => ({ id: item.project.id, name: item.project.name }))
    : [];

  return (
    <div className="mx-auto w-full min-w-0 max-w-[820px]">
      <McpIntegrationPanel
        keys={keys}
        teams={teams.map((team) => ({ slug: team.slug, name: team.name }))}
        spaceRef={spaceRef}
        mcpOrigin={process.env.MCP_PUBLIC_ORIGIN}
        mcpEnabled={mcpEnabled}
        teamId={ambientTeam?.id}
        teamProjects={teamProjects}
      />
    </div>
  );
}
