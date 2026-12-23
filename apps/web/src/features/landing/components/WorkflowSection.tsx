"use client";

import {
  ChartNoAxesCombined,
  FileText,
  Flag,
  ListChecks,
  Terminal,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { motion } from "motion/react";

import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeadingRhythm, landingIntroRhythm, landingSectionTitleClass } from "../typography";

const WORKFLOW_KEYS = [
  "task",
  "milestone",
  "mcp",
  "analysis",
  "document",
  "virtual",
] as const;

type WorkflowKey = (typeof WORKFLOW_KEYS)[number];

const CARD_VISUALS: Record<
  WorkflowKey,
  { icon: LucideIcon; iconClassName: string; dashed?: boolean }
> = {
  task: {
    icon: ListChecks,
    iconClassName: "bg-[var(--info-bg)] text-[var(--info-600)]",
  },
  milestone: {
    icon: Flag,
    iconClassName: "bg-[var(--accent-tangerine-bg)] text-[var(--accent-tangerine-text)]",
  },
  mcp: {
    icon: Terminal,
    iconClassName: "bg-[var(--purple-08)] text-[var(--purple-600)]",
  },
  analysis: {
    icon: ChartNoAxesCombined,
    iconClassName: "bg-[var(--success-bg)] text-[var(--success-600)]",
  },
  document: {
    icon: FileText,
    iconClassName: "bg-[var(--accent-sky-bg)] text-[var(--accent-sky)]",
  },
  virtual: {
    icon: Users,
    iconClassName: "bg-[var(--accent-lavender-bg)] text-[var(--accent-lavender-text)]",
    dashed: true,
  },
};

/** 同一项目数据在任务、里程碑、MCP、分析、文档和未来虚拟成员之间连续流动。 */
export function WorkflowSection() {
  const t = useTranslations("landing");
  const locale = useLocale();

  return (
    <section
      id="workflow"
      data-testid="landing-workflow"
      className="scroll-mt-16 overflow-hidden border-y border-[var(--border-subtle)] bg-[var(--surface-subtle)]"
    >
      <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20 lg:py-24">
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr] lg:items-end lg:gap-16"
        >
          <div>
            <motion.p
              variants={fadeUp}
              className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--purple-600)]"
            >
              {t("workflow.label")}
            </motion.p>
            <motion.h2
              variants={fadeUp}
              className={`mt-3 max-w-[560px] text-balance ${landingSectionTitleClass} font-extrabold text-[var(--ink-900)] ${landingHeadingRhythm(locale, "leading-[1.1] tracking-[-0.03em]")}`}
            >
              {t("workflow.title")}
            </motion.h2>
          </div>
          <motion.p
            variants={fadeUp}
            className={`max-w-[520px] text-base text-[var(--ink-500)] lg:justify-self-end ${landingIntroRhythm(locale)}`}
          >
            {t("workflow.copy")}
          </motion.p>
        </motion.div>

        <div data-testid="workflow" className="mt-10 overflow-hidden sm:mt-12">
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-60px" }}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:gap-3"
          >
            {WORKFLOW_KEYS.map((key) => {
              const visual = CARD_VISUALS[key];
              const Icon = visual.icon;
              return (
                <motion.article
                  key={key}
                  variants={fadeUp}
                  data-workflow-card={key}
                  className={`flex h-full min-h-[184px] flex-col rounded-[var(--radius-card)] border bg-[var(--surface-white)] p-4 shadow-[var(--shadow-rest)] lg:min-h-[224px] ${
                    visual.dashed
                      ? "border-dashed border-[var(--purple-30)]"
                      : "border-[var(--border-default)]"
                  }`}
                >
                  <span
                    className={`flex size-8 items-center justify-center rounded-[var(--radius-pill)] ${visual.iconClassName}`}
                  >
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <p className="mt-4 text-[10px] font-extrabold tracking-[0.1em] text-[var(--ink-500)]">
                    {t(`workflow.items.${key}.label`)}
                  </p>
                  <h3
                    className={`mt-1.5 text-[15px] font-bold leading-snug text-[var(--ink-900)] ${
                      key === "mcp" ? "break-all font-mono text-[13px]" : ""
                    }`}
                  >
                    {t(`workflow.items.${key}.title`)}
                  </h3>
                  <p className="mt-auto pt-2 text-[12px] leading-[1.65] text-[var(--ink-500)]">
                    {t(`workflow.items.${key}.body`)}
                  </p>
                </motion.article>
              );
            })}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
