import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { JoinByCodeForm } from "@/features/workspaces/joins/components/JoinByCodeForm";
import { createTeamHref } from "@open-doing/core/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("joinTeamTitle") };
}

/**
 * 凭码加入页：输入团队加入码发起申请，由 owner/admin 审批。
 *
 * 本页是静态页；团队空间路由已迁至 /space/[teamSlug]，
 * 不再与团队 slug 冲突。真正取团队按码查询在 server action 内完成。
 */
export default async function JoinTeamPage() {
  await requireUser();
  const t = await getTranslations("teams");

  return (
    <PageContainer width="medium" className="py-8">
      <PageHeader className="mb-8" title={t("joinPageTitle")} subtitle={t("joinPageSubtitle")} />

      <JoinByCodeForm />

      <p className="mt-8 text-[13px] text-[var(--ink-500)]">
        {t("noJoinCodeBefore")}{" "}
        <Link href={createTeamHref()} className="font-semibold text-[var(--purple-600)]">
          {t("createOwnTeam")}
        </Link>
      </p>
    </PageContainer>
  );
}
