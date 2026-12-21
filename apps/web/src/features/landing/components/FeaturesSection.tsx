"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  CalendarDays,
  ChartNoAxesCombined,
  LayoutDashboard,
  ListChecks,
} from "lucide-react";
import { motion } from "motion/react";

import analysisShot from "../assets/analysis.png";
import calendarShot from "../assets/calendar.png";
import dashboardShot from "../assets/dashboard.png";
import kanbanShot from "../assets/kanban.png";
import { fadeUp, staggerContainer } from "../motion-presets";

const FEATURE_ITEMS = [
  {
    key: "dashboard",
    shot: dashboardShot,
    icon: LayoutDashboard,
    cardClassName: "lg:col-span-7",
    frameClassName: "aspect-[16/10]",
    titleClassName: "sm:text-[24px]",
  },
  {
    key: "tasks",
    shot: kanbanShot,
    icon: ListChecks,
    cardClassName: "lg:col-span-5 lg:mt-12",
    frameClassName: "aspect-[16/10]",
    titleClassName: "",
  },
  {
    key: "calendar",
    shot: calendarShot,
    icon: CalendarDays,
    cardClassName: "lg:col-span-5",
    frameClassName: "aspect-[16/10]",
    titleClassName: "",
  },
  {
    key: "analysis",
    shot: analysisShot,
    icon: ChartNoAxesCombined,
    cardClassName: "lg:col-span-7 lg:-mt-6",
    frameClassName: "aspect-[21/10]",
    titleClassName: "sm:text-[22px]",
  },
] as const;

/** 项目系统：用大小和位置错位的 bento 截图卡呈现四个核心模块。 */
export function FeaturesSection() {
  const t = useTranslations("landing");

  return (
    <section
      id="features"
      data-testid="landing-features"
      className="relative scroll-mt-16 overflow-hidden border-y border-[var(--border-subtle)] bg-[var(--surface-subtle)]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-24 h-[480px] bg-[radial-gradient(ellipse_at_15%_20%,color-mix(in_srgb,var(--purple-600)_9%,transparent),transparent_60%),radial-gradient(ellipse_at_88%_60%,color-mix(in_srgb,var(--cyan-500)_9%,transparent),transparent_62%)]"
      />
      <div className="relative mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20 lg:py-24">
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          className="grid gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-end lg:gap-12"
        >
          <div>
            <motion.p
              variants={fadeUp}
              className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--purple-600)]"
            >
              {t("system.label")}
            </motion.p>
            <motion.h2
              variants={fadeUp}
              className="mt-3 max-w-[560px] text-balance text-[clamp(2rem,3.8vw,3.35rem)] font-extrabold leading-[1.1] tracking-[-0.03em] text-[var(--ink-900)]"
            >
              {t("system.title")}
            </motion.h2>
          </div>
          <motion.p
            variants={fadeUp}
            className="max-w-[520px] text-base leading-[1.72] text-[var(--ink-500)] lg:justify-self-end"
          >
            {t("system.copy")}
          </motion.p>
        </motion.div>

        <motion.div
          data-testid="features"
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-60px" }}
          className="mt-10 grid items-start gap-4 sm:gap-5 md:grid-cols-2 lg:mt-14 lg:grid-cols-12"
        >
          {FEATURE_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <motion.article
                key={item.key}
                variants={fadeUp}
                whileHover={{ y: -6 }}
                data-feature={item.key}
                className={`h-full overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-default)] bg-[var(--surface-white)] shadow-[var(--shadow-card-hover)] md:col-span-1 ${item.cardClassName}`}
              >
                <div
                  data-feature-frame={item.key}
                  className={`relative overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)] ${item.frameClassName}`}
                >
                  <Image
                    src={item.shot}
                    alt={t(`system.items.${item.key}.alt`)}
                    fill
                    sizes="(min-width: 1024px) 620px, (min-width: 768px) 50vw, 100vw"
                    className="object-cover object-top"
                  />
                </div>

                <div className="p-5 sm:p-6">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--purple-08)] text-[var(--purple-600)]">
                      <Icon aria-hidden="true" className="size-4" />
                    </span>
                    <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--purple-600)]">
                      {t(`system.items.${item.key}.tag`)}
                    </span>
                  </div>
                  <h3
                    className={`mt-4 text-[20px] font-extrabold leading-snug tracking-[-0.02em] text-[var(--ink-900)] ${item.titleClassName}`}
                  >
                    {t(`system.items.${item.key}.title`)}
                  </h3>
                  <p className="mt-2.5 text-[13px] leading-[1.7] text-[var(--ink-500)] sm:text-[14px]">
                    {t(`system.items.${item.key}.body`)}
                  </p>
                </div>
              </motion.article>
            );
          })}
        </motion.div>
      </div>
    </section>
  );
}
