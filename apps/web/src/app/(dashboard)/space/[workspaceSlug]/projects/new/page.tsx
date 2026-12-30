import { PageContainer } from "@/components/ui/PageContainer";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { CARD_SHELL } from "@/components/ui/card";
import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireWorkspaceAccess } from "@/features/workspaces/access";
import { TeamProjectCreatePanel } from "@/features/projects/components/TeamProjectForm";
import { listWorkspaceProjects } from "@open-doing/core/features/projects/service";
import { can } from "@open-doing/core/features/workspaces/permissions";
import { listTags } from "@open-doing/core/features/tags/service";
import { moduleHref } from "@open-doing/core/lib/routes";

interface NewWorkspaceProjectPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{ workspaceSlug: string }>;
}

/**
 * 新建工作空间项目页。
 *
 * 仅 owner/admin 可进入：不存在的工作空间、非成员、member / guest 一律 404，
 * 不披露工作空间或权限细节；action 层同样鉴权。
 */
export default async function NewWorkspaceProjectPage({
  params,
}: NewWorkspaceProjectPageProps) {
  const { workspaceSlug } = await params;
  const t = await getTranslations("projects");
  const tCommon = await getTranslations("common");
  const tNav = await getTranslations("nav");

  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );
  if (!can(membership.role, "workspace:manage_projects")) {
    notFound();
  }

  const projectTagPool = (
    await listTags({ workspaceId: workspace.id, viewerId: user.id })
  ).filter((tag) => tag.type === "project");
  const dependencyPool = (await listWorkspaceProjects(workspace.id, user.id))
    .map(({ id, name, slug, leadId }) => ({
      id,
      name,
      slug,
      mine: leadId === user.id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PageContainer width="form">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[
          { label: workspace.name },
          { label: tNav("projects"), href: moduleHref(workspace.slug, "projects") },
          { label: t("newProjectTitle") },
        ]}
      />

      <PageHeader
        className="mt-2"
        title={t("newProjectTitle")}
        subtitle={t("newProjectHint")}
      />

      <section className={`mt-5 ${CARD_SHELL} p-5`}>
        <TeamProjectCreatePanel
          workspaceId={workspace.id}
          workspaceSlug={workspace.slug}
          projectTagPool={projectTagPool}
          dependencyPool={dependencyPool}
        />
      </section>
    </PageContainer>
  );
}
