import { PageContainer } from "@/components/ui/PageContainer";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { CARD_SHELL } from "@/components/ui/card";
import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { TeamProjectCreatePanel } from "@/features/projects/components/TeamProjectForm";
import { listTeamProjects } from "@open-doing/core/features/projects/service";
import { can, getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug } from "@open-doing/core/features/teams/service";
import { listTags } from "@open-doing/core/features/tags/service";

interface NewTeamProjectPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{ teamSlug: string }>;
}

/**
 * 新建团队项目页（J-1）。
 *
 * 仅 owner/admin 可进入：不存在的团队、非成员、member 一律 404，
 * 不披露团队或权限细节；action 层同样鉴权。
 */
export default async function NewTeamProjectPage({
  params,
}: NewTeamProjectPageProps) {
  const { teamSlug } = await params;
  const t = await getTranslations("projects");
  const tCommon = await getTranslations("common");
  const tNav = await getTranslations("nav");

  const user = await requireUser();
  const team = await getTeamBySlug(teamSlug);

  if (!team) notFound();

  const membership = await getMembership(team.id, user.id);
  if (!can(membership?.role ?? null, "team:manage_projects")) {
    notFound();
  }

  const projectTagPool = (await listTags({ teamId: team.id })).filter(
    (tag) => tag.type === "project",
  );
  const dependencyPool = (await listTeamProjects(team.id))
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
          { label: team.name },
          { label: tNav("projects"), href: `/space/${teamSlug}/projects` },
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
          teamId={team.id}
          teamSlug={team.slug}
          projectTagPool={projectTagPool}
          dependencyPool={dependencyPool}
        />
      </section>
    </PageContainer>
  );
}
