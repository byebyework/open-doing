import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { JoinByCodeForm } from "@/features/workspaces/joins/components/JoinByCodeForm";
import { createWorkspaceHref } from "@open-doing/core/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("joinTeamTitle") };
}

/**
 * 凭码加入工作空间页：输入加入码发起申请，由 owner/admin 审批。
 *
 * 本页是静态页；工作空间路由在 /space/[workspaceSlug]，
 * 真正取工作空间按码查询在 server action 内完成。
 */
export default async function JoinWorkspacePage() {
  await requireUser();
  const t = await getTranslations("teams");

  return (
    <PageContainer width="medium" className="py-8">
      <PageHeader className="mb-8" title={t("joinPageTitle")} subtitle={t("joinPageSubtitle")} />

      <JoinByCodeForm />

      <p className="mt-8 text-[13px] text-[var(--ink-500)]">
        {t("noJoinCodeBefore")}{" "}
        <Link href={createWorkspaceHref()} className="font-semibold text-[var(--purple-600)]">
          {t("createOwnTeam")}
        </Link>
      </p>
    </PageContainer>
  );
}
