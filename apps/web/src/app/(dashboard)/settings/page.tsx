import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { displayName } from "@open-doing/types";

import { SOFT_PANEL_SHELL } from "@/components/ui/card";
import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { Alert } from "@/components/ui/shadcn/alert";
import { Badge } from "@/components/ui/shadcn/badge";
import { requireUser } from "@/features/auth/session";
import { AvatarSetting } from "@/features/users/components/AvatarSetting";
import { ChangePasswordForm } from "@/features/users/components/ChangePasswordForm";
import { LanguageSetting } from "@/features/users/components/LanguageSetting";
import { ProfileForm } from "@/features/users/components/ProfileForm";
import { ReminderToggleList } from "@/features/users/components/ReminderToggleList";
import { UidCopyField } from "@/features/users/components/UidCopyField";
import {
  getProfile,
  getReminderPrefs,
  getUserLanguage,
} from "@open-doing/core/features/users/service";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("personalSettingsTitle") };
}

/** 设置分区：淡框面板，保留表单边界但不使用常驻阴影。 */
const CARD_CLASS = `${SOFT_PANEL_SHELL} p-5`;

/** 卡片头部：左侧标题（可带 ⓘ 说明徽章）、右侧说明（对照原型 `.card-header`）。 */
function SettingsCardHeader({
  title,
  caption,
  hint,
}: {
  title: string;
  caption: string;
  hint?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <h2 className="flex-1 text-[16px] font-semibold text-[var(--ink-900)]">
        {title}
      </h2>
      {hint}
      <span className="text-right text-[12px] text-[color:var(--color-text-muted)]">{caption}</span>
    </div>
  );
}

/**
 * 个人设置页（RSC，`/settings` 系统级路由）。
 *
 * 文案与版式对照 `docs/archive/prototypes/space-settings-personal.html`：个人资料
 * （昵称 / 性别 / 邮箱 / 电话）、账户安全（改密码）、任务提醒（临期 /
 * 逾期开关，作用于 due-scan）、项目排序（服务端按最近活动排序的静态
 * 说明）。MCP 密钥与熔断开关在 `/mcp-integration` 页面。交互下沉到
 * client 包装件。
 */
export default async function PersonalSettingsPage() {
  const user = await requireUser();
  const profile = await getProfile(user.id);
  const prefs = await getReminderPrefs(user.id);
  const userLanguage = await getUserLanguage(user.id);
  const t = await getTranslations("settings");
  const tProfile = await getTranslations("users.profile");
  const tCommon = await getTranslations("common");

  return (
    // 单列收窄：容器贴合表单内容宽（~600px），输入框全宽填满卡片，避免右侧留白。
    <PageContainer width="narrow">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: t("title") }]}
      />
      <PageHeader className="mb-6" title={t("title")} subtitle={t("subtitle")} />

      <div className="flex flex-col gap-6">
        <section className={CARD_CLASS}>
          <SettingsCardHeader
            title={tProfile("title")}
            caption={tProfile("description")}
          />

          <AvatarSetting
            userId={user.id}
            name={displayName(user)}
            image={profile.image}
          />

          <div
            className="mb-4 flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-4"
            data-testid="settings-username-row"
          >
            <span className="text-[13px] font-semibold text-[var(--ink-900)]">
              {tProfile("usernameLabel")}
            </span>
            <span
              data-testid="settings-username-value"
              className="min-w-0 truncate font-mono text-[13px] text-[var(--ink-500)]"
            >
              {user.username}
            </span>
          </div>

          {/* Doing ID 只读展示：邀请页文案承诺「在个人资料中可随时查看 UID」，在此兑现。 */}
          <UidCopyField uid={user.uid} />

          <ProfileForm profile={profile} />
        </section>

        <section className={CARD_CLASS}>
          <SettingsCardHeader
            title={t("accountSecurity")}
            caption={t("accountSecurityCaption")}
          />

          <ChangePasswordForm />
        </section>

        <section className={CARD_CLASS}>
          <SettingsCardHeader
            title={t("reminders")}
            caption={t("remindersCaption")}
            hint={
              // 提醒说明收敛为 ⓘ 徽章；remindersDisabledAlert 属警示内容，保持直显。
              <HintBadge
                ariaLabel={t("remindersHintAria")}
                title={t("reminders")}
                items={[t("remindersHint")]}
              />
            }
          />

          <ReminderToggleList prefs={prefs} />

          <LanguageSetting language={userLanguage ?? "zh"} />

          <Alert variant="info" className="mt-4">
            {t("remindersDisabledAlert")}
          </Alert>
        </section>

        <section className={CARD_CLASS}>
          <SettingsCardHeader
            title={t("projectOrdering")}
            caption={t("projectOrderingCaption")}
            hint={
              <HintBadge
                ariaLabel={t("projectOrderingHintAria")}
                title={t("projectOrdering")}
                items={[t("projectOrderingHint"), t("orderingScopeAlert")]}
              />
            }
          />

          <div className="flex items-center gap-4 py-[15px]">
            <div className="min-w-0 flex-1 leading-[1.45]">
              <div className="text-[13px] font-semibold text-[var(--ink-900)]">
                {t("byRecentActivity")}
              </div>
              <div className="mt-0.5 text-[12px] text-[color:var(--color-text-muted)]">
                {t("byRecentActivityDesc")}
              </div>
            </div>
            <Badge
              variant="outline"
              className="flex-none rounded-[var(--radius-pill)] border-transparent bg-[var(--info-bg)] px-2 py-0 text-[12px] font-medium leading-5 text-[var(--info-500)]"
            >
              {t("currentRule")}
            </Badge>
          </div>
        </section>
      </div>
    </PageContainer>
  );
}
