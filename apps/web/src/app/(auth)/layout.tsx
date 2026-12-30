import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { AuthShell } from "@/features/auth/components/AuthShell";
import { getCurrentUser } from "@/features/auth/session";
import { resolveHomeHref } from "@/features/workspaces/home";
import { getRequestLocale } from "@/i18n/server";

/**
 * 认证路由布局：静谧协作空间背景 + 居中的登录 / 注册面板。
 * 已登录用户访问 /login、/register 时统一跳到默认工作空间首页。
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (user) redirect(await resolveHomeHref(user.id));

  const [locale, t] = await Promise.all([
    getRequestLocale(),
    getTranslations("auth"),
  ]);

  return (
    <AuthShell
      locale={locale}
      backHomeLabel={t("backHome")}
      brandHomeLabel={t("brandHome")}
    >
      {children}
    </AuthShell>
  );
}
