import { getTranslations } from "next-intl/server";
import type { AppLocale } from "@open-doing/core/i18n/config";

import { HeroAnimated, type HeroCopy } from "./HeroAnimated";

interface HeroProps {
  locale: AppLocale;
}

/**
 * 落地页首屏 RSC 外壳：从 `landing` 命名空间读取全部文案，以可序列化的
 * `HeroCopy` 传入客户端动效组件。MCP 命令含 `<origin>` / `<key>`，必须用
 * `t.raw`，避免 next-intl 将其识别为富文本标签。
 */
export async function Hero({ locale }: HeroProps) {
  const t = await getTranslations("landing");

  const copy: HeroCopy = {
    badge: t("hero.badge"),
    title: t("hero.title"),
    subtitle: t("hero.subtitle"),
    ctaStart: t("hero.ctaStart"),
    ctaWorkflow: t("hero.ctaWorkflow"),
    trust: t("hero.trust"),
    mcpReady: t("hero.mcpReady"),
    dashboardAlt: t("hero.dashboardAlt"),
    reminderCard: t("hero.reminderCard"),
    aiCard: t("hero.aiCard"),
    consoleTitle: t("hero.consoleTitle"),
    metricProjects: t("hero.metricProjects"),
    metricProjectsValue: t("hero.metricProjectsValue"),
    metricDue: t("hero.metricDue"),
    metricDueValue: t("hero.metricDueValue"),
    metricDone: t("hero.metricDone"),
    metricDoneValue: t("hero.metricDoneValue"),
    taskLabel: t("hero.taskLabel"),
    taskStatus: t("hero.taskStatus"),
    taskDue: t("hero.taskDue"),
    aiViaMcp: t("hero.aiViaMcp"),
    aiTools: t("hero.aiTools"),
    aiBounds: t("hero.aiBounds"),
    hudTeamLoad: t("hero.hudTeamLoad"),
    hudTeamLoadValue: t("hero.hudTeamLoadValue"),
    hudDocuments: t("hero.hudDocuments"),
    hudDocumentsValue: t("hero.hudDocumentsValue"),
    hudVirtualTeam: t("hero.hudVirtualTeam"),
    hudVirtualValue: t("hero.hudVirtualValue"),
    command: t.raw("mcp.command.value"),
  };

  return <HeroAnimated copy={copy} locale={locale} />;
}
