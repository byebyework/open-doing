import { getTranslations } from "next-intl/server";

import { LANDING_NAV_ITEMS } from "./LandingNavView";

/**
 * 落地页页脚：顶部发丝线 + 极简单行。
 *
 * 左侧版权（landing.footer.copyright），右侧锚点链接与导航共用
 * LANDING_NAV_ITEMS 和 landing.nav.* 文案，避免两处目标漂移。
 * 锚点指向各区块自带的 `id` + `scroll-mt-16`，与 LandingNav 同一约定。
 */
export async function LandingFooter() {
  const t = await getTranslations("landing");

  const navLinks = LANDING_NAV_ITEMS.map((item) => ({
    href: item.href,
    label: t(`nav.${item.messageKey}`),
  }));

  return (
    <footer className="border-t border-[var(--border-default)] bg-[var(--surface-white)]">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-8 sm:px-6">
        <span
          translate="no"
          className="text-[12px] text-[var(--ink-500)]"
        >
          {t("footer.copyright")}
        </span>
        <nav aria-label={t("nav.footerNav")} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="inline-flex min-h-11 items-center rounded px-2 py-2 text-[12px] text-[var(--ink-500)] transition-colors duration-150 hover:text-[var(--purple-600)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            >
              {link.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
