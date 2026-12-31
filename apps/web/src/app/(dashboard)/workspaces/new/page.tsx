import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { listWorkspacesForUser } from "@open-doing/core/features/workspaces/service";
import { CreateWorkspaceForm } from "@/features/workspaces/components/CreateWorkspaceForm";
import { joinWorkspaceHref } from "@open-doing/core/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("createWorkspaceTitle") };
}

/** 创建工作空间页：成功后创建者自动成为 owner 并跳转工作空间设置。 */
export default async function CreateWorkspacePage() {
  const user = await requireUser();
  const t = await getTranslations("teams");
  const takenPrefixes = (await listWorkspacesForUser(user.id)).map(
    (workspace) => workspace.prefix,
  );

  return (
    <PageContainer width="xs" className="py-10">
      <PageHeader
        className="mb-8"
        titleTestId="create-workspace-heading"
        title={t("createTitle")}
        subtitle={t("createSubtitle")}
      />

      <CreateWorkspaceForm takenPrefixes={takenPrefixes} />

      <p className="mt-8 text-center text-[13px] text-[var(--ink-500)]">
        {t("haveJoinCode")}{" "}
        <Link href={joinWorkspaceHref()} className="font-semibold text-[var(--purple-600)]">
          {t("joinByCode")}
        </Link>
      </p>
    </PageContainer>
  );
}
