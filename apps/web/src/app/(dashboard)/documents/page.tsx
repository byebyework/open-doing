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
import { listProjectsForWorkspaces } from "@open-doing/core/features/projects/service";
import { listWorkspacesForUser } from "@open-doing/core/features/workspaces/service";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("documents");

  return { title: t("indexTitle") };
}

/**
 * 文档索引页（RSC，顶级模块 /documents）：跨工作空间聚合——本人私有文档 +
 * 各工作空间可见文档逐工作空间取数后按 id 去重合并（服务层的可见性过滤按
 * 工作空间口径，聚合去重后仍是 viewer 可见的同一集合）；置顶卡片走用户级 pin。
 */
export default async function DocumentsPage() {
  const t = await getTranslations("documents");
  const tCommon = await getTranslations("common");
  const user = await requireUser();
  const workspaces = await listWorkspacesForUser(user.id);
  const today = todayInShanghai();
  const [privateDocs, workspaceLists, projects, pinned] = await Promise.all([
    listSpaceDocuments({
      viewerId: user.id,
      space: { kind: "private", ownerId: user.id },
    }),
    Promise.all(
      workspaces.map((workspace) =>
        listSpaceDocuments({
          viewerId: user.id,
          space: { kind: "workspace", workspaceId: workspace.id },
        }),
      ),
    ),
    listProjectsForWorkspaces(
      workspaces.map((workspace) => workspace.id),
      user.id,
    ),
    listPinnedDocuments(user.id),
  ]);

  const byId = new Map<string, (typeof privateDocs)[number]>();
  for (const document of [...privateDocs, ...workspaceLists.flat()]) {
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
        projects={projects.map((project) => ({
          id: project.id,
          name: project.name,
        }))}
        today={today}
      />
    </PageContainer>
  );
}
