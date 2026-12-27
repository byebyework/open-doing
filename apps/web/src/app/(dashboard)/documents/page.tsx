import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { DocsIndex } from "@/features/documents/components/DocsIndex";
import {
  listPinnedDocuments,
  listSpaceDocuments,
} from "@open-doing/core/features/documents/service";
import { listTeamProjectsForTeams } from "@open-doing/core/features/projects/service";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("documents");

  return { title: t("indexTitle") };
}

/**
 * 文档索引页（RSC，顶级模块 /documents）：跨空间聚合——个人私人文档 +
 * 各团队成员文档逐空间取数后按 id 去重合并（服务层的可见性过滤按空间
 * 口径，聚合去重后仍是 viewer 可见的同一集合）；置顶卡片走用户级 pin。
 */
export default async function DocumentsPage() {
  const t = await getTranslations("documents");
  const tCommon = await getTranslations("common");
  const user = await requireUser();
  const teams = await listTeamsForUser(user.id);
  const today = todayInShanghai();
  const [personal, teamLists, teamProjects, pinned] = await Promise.all([
    listSpaceDocuments({
      viewerId: user.id,
      space: { kind: "personal", ownerId: user.id },
    }),
    Promise.all(
      teams.map((team) =>
        listSpaceDocuments({
          viewerId: user.id,
          space: { kind: "team", teamId: team.id },
        }),
      ),
    ),
    listTeamProjectsForTeams(teams.map((team) => team.id)),
    listPinnedDocuments(user.id),
  ]);

  const byId = new Map<string, (typeof personal)[number]>();
  for (const document of [...personal, ...teamLists.flat()]) {
    byId.set(document.id, document);
  }
  const documents = [...byId.values()].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: t("indexTitle") }]}
      />
      <DocsIndex
        documents={documents}
        pinnedDocuments={pinned}
        viewerId={user.id}
        space={{ kind: "personal" }}
        projects={teamProjects.map((project) => ({
          id: project.id,
          name: project.name,
        }))}
        today={today}
      />
    </PageContainer>
  );
}
