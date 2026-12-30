import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { TagsModuleView } from "@/features/tags/components/TagsModuleView";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { can } from "@open-doing/core/features/workspaces/permissions";
import { listTags } from "@open-doing/core/features/tags/service";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/tags">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const t = await getTranslations("labels");
  const tNav = await getTranslations("nav");
  const user = await requireUser();

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("title") };

  return {
    title: `${t("title")} · ${access.workspace.name} · ${await tNav("tags")}`,
  };
}

/**
 * 工作空间标签模块：成员只读可见；owner/admin 可管理（管理动作按权限渲染）；
 * guest 服务层返回空标签池（不可见）。
 */
export default async function WorkspaceTagsPage(
  props: PageProps<"/space/[workspaceSlug]/tags">,
) {
  const { workspaceSlug } = await props.params;
  const t = await getTranslations("labels");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const tags = await listTags({ workspaceId: workspace.id, viewerId: user.id });

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("tags") }]}
      />
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <div className="mt-8">
        <TagsModuleView
          space={{ kind: "team", teamId: workspace.id }}
          initialTags={tags}
          canManage={can(membership.role, "workspace:manage_tags")}
        />
      </div>
    </PageContainer>
  );
}
