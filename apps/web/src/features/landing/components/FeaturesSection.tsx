"use client";

import type { CSSProperties } from "react";
import Image, { type StaticImageData } from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { Variants } from "motion/react";
import { motion } from "motion/react";

import { OD_EASE } from "@/components/ui/overlay-motion";

import analysisShot from "../assets/theater-analysis.png";
import calendarShot from "../assets/theater-calendar.png";
import dashboardShot from "../assets/theater-dashboard.png";
import tasksShot from "../assets/theater-tasks.png";
import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeadingRhythm, landingIntroRhythm, landingFeatureTitleClass } from "../typography";

const FEATURE_ITEMS = [
  {
    key: "dashboard",
    shot: dashboardShot,
    positionClassName: "lg:absolute lg:left-[13%] lg:top-[72px] lg:w-[74%] lg:z-[3]",
    transformClassName: "lg:[transform:rotateX(2deg)]",
    frameClassName: "aspect-[16/10] lg:aspect-[16/9.2]",
    sizes: "(min-width: 1024px) 830px, 100vw",
    showWindowTitle: true,
    labelClassName: "",
  },
  {
    key: "tasks",
    shot: tasksShot,
    positionClassName: "lg:absolute lg:-left-[2%] lg:top-0 lg:w-[31%] lg:z-[4]",
    transformClassName: "lg:[transform:rotateY(7deg)_rotate(-3deg)]",
    frameClassName: "aspect-[16/10]",
    sizes: "(min-width: 1024px) 360px, 100vw",
    showWindowTitle: false,
    labelClassName: "lg:-bottom-4 lg:left-3",
  },
  {
    key: "calendar",
    shot: calendarShot,
    positionClassName: "lg:absolute lg:right-[4%] lg:-bottom-2 lg:w-[38%] lg:z-[5]",
    transformClassName: "lg:[transform:rotate(1.5deg)]",
    frameClassName: "aspect-[16/10]",
    sizes: "(min-width: 1024px) 450px, 100vw",
    showWindowTitle: false,
    labelClassName: "lg:bottom-5 lg:right-5",
  },
  {
    key: "analysis",
    shot: analysisShot,
    positionClassName: "lg:absolute lg:-right-[2%] lg:top-6 lg:w-[34%] lg:z-[2]",
    transformClassName: "lg:[transform:rotateY(-7deg)_rotate(2deg)]",
    frameClassName: "aspect-[16/10]",
    sizes: "(min-width: 1024px) 400px, 100vw",
    showWindowTitle: false,
    labelClassName: "lg:-bottom-4 lg:right-3",
  },
] as const satisfies ReadonlyArray<{
  key: "dashboard" | "tasks" | "calendar" | "analysis";
  shot: StaticImageData;
  positionClassName: string;
  transformClassName: string;
  frameClassName: string;
  sizes: string;
  showWindowTitle: boolean;
  labelClassName: string;
}>;

const THEATER_GLOW_STYLE: CSSProperties = {
  backgroundImage:
    "radial-gradient(ellipse at 72% 36%, color-mix(in srgb, var(--purple-600) 28%, transparent), transparent 48%), radial-gradient(ellipse at 18% 82%, color-mix(in srgb, var(--cyan-500) 11%, transparent), transparent 42%)",
};

const THEATER_GRID_STYLE: CSSProperties = {
  backgroundImage:
    "linear-gradient(color-mix(in srgb, var(--surface-white) 3.5%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--surface-white) 3.5%, transparent) 1px, transparent 1px)",
  backgroundSize: "72px 72px",
  maskImage:
    "linear-gradient(to bottom, transparent, var(--surface-theater) 30%, var(--surface-theater) 75%, transparent)",
  WebkitMaskImage:
    "linear-gradient(to bottom, transparent, var(--surface-theater) 30%, var(--surface-theater) 75%, transparent)",
};

const screenEnter: Variants = {
  hidden: { opacity: 0, y: 42, scale: 0.96 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.68, ease: OD_EASE.decelerate },
  },
};

/** 项目系统：四块真实界面在深色透视剧场中层叠，底部保留可扫读的模块说明。 */
export function FeaturesSection() {
  const t = useTranslations("landing");
  const locale = useLocale();
  const title = t("system.title");
  const titleMatch = title.match(/^(.*?[，,])(\s*)(.*)$/);
  const titleLead = titleMatch?.[1] ?? title;
  const titleTail = titleMatch?.[3];

  return (
    <section
      id="features"
      data-testid="landing-features"
      className="relative isolate scroll-mt-16 overflow-hidden bg-[var(--surface-theater)] py-16 text-[var(--surface-white)] sm:py-20 lg:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={THEATER_GLOW_STYLE}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={THEATER_GRID_STYLE}
      />

      <div className="relative mx-auto max-w-[1120px] px-4 sm:px-6">
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
        >
          <motion.p
            variants={fadeUp}
            className="flex items-center gap-2.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--purple-300)]"
          >
            <span
              aria-hidden="true"
              className="h-0.5 w-6 shrink-0 bg-[var(--purple-600)]"
            />
            {t("system.label")}
          </motion.p>
          <motion.h2
            variants={fadeUp}
            aria-label={title}
            className={`mt-4 max-w-[850px] text-balance ${landingFeatureTitleClass} font-extrabold text-[var(--surface-white)] ${landingHeadingRhythm(locale, "leading-[1.07] tracking-[-0.045em]")}`}
          >
            {titleLead}
            {titleTail ? (
              <>
                <br />
                {titleTail}
              </>
            ) : null}
          </motion.h2>
          <motion.p
            variants={fadeUp}
            className={`max-w-[620px] text-sm text-(--surface-white)/60 sm:text-base ${landingIntroRhythm(locale, "mt-5 leading-[1.75]")}`}
          >
            {t("system.copy")}
          </motion.p>
        </motion.div>

        <motion.div
          data-testid="features"
          data-layout="theater"
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-60px" }}
          className="mt-10 flex flex-col gap-5 sm:gap-6 lg:mt-14 lg:block lg:h-[680px] lg:[perspective:1400px]"
        >
          {FEATURE_ITEMS.map((item) => (
            <figure
              key={item.key}
              data-feature={item.key}
              data-screen={item.key}
              className={`relative m-0 min-w-0 ${item.positionClassName} ${item.transformClassName}`}
            >
              <motion.div
                variants={screenEnter}
                className="overflow-hidden rounded-[var(--radius-card)] border border-(--surface-white)/20 bg-[var(--surface-white)] shadow-[var(--shadow-theater)]"
              >
                <div className="flex h-[34px] items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-white)] px-3.5">
                  {[0, 1, 2].map((dot) => (
                    <span
                      key={dot}
                      aria-hidden="true"
                      className="size-[7px] rounded-full bg-[var(--border-strong)]"
                    />
                  ))}
                  {item.showWindowTitle ? (
                    <span className="ml-2 truncate text-[10px] font-medium tracking-[0.04em] text-[var(--ink-400)]">
                      {t("system.windowTitle")}
                    </span>
                  ) : null}
                </div>
                <div
                  data-feature-frame={item.key}
                  className={`relative overflow-hidden bg-[var(--surface-subtle)] ${item.frameClassName}`}
                >
                  <Image
                    src={item.shot}
                    alt={t(`system.items.${item.key}.alt`)}
                    fill
                    sizes={item.sizes}
                    className="object-cover object-top"
                  />
                </div>
              </motion.div>

              {item.key !== "dashboard" ? (
                <figcaption
                  className={`pointer-events-none absolute z-10 hidden items-center rounded-[var(--radius-pill)] border border-(--surface-white)/15 bg-(--ink-900)/80 px-3.5 py-2.5 text-[11px] font-bold text-[var(--surface-white)] shadow-[var(--shadow-popover)] backdrop-blur-md lg:inline-flex ${item.labelClassName}`}
                >
                  {t(`system.items.${item.key}.stageLabel`)}
                </figcaption>
              ) : null}
            </figure>
          ))}
        </motion.div>

        <motion.div
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-40px" }}
          className="mt-10 grid gap-6 border-t border-(--surface-white)/10 pt-7 sm:grid-cols-2 lg:mt-8 lg:grid-cols-4 lg:gap-6"
        >
          {FEATURE_ITEMS.map((item) => (
            <motion.article
              key={item.key}
              variants={fadeUp}
              data-feature-copy={item.key}
            >
              <p className="text-[11px] font-extrabold tracking-[0.1em] text-[var(--purple-300)]">
                {t(`system.items.${item.key}.tag`)}
              </p>
              <h3 className="mt-2 text-[15px] font-bold leading-[1.45] text-[var(--surface-white)]">
                {t(`system.items.${item.key}.title`)}
              </h3>
              <p className="mt-2 text-[12px] leading-[1.65] text-(--surface-white)/50">
                {t(`system.items.${item.key}.body`)}
              </p>
            </motion.article>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
