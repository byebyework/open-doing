"use client";

import {
  FileText,
  FolderKanban,
  Link2,
  ListChecks,
  LockKeyhole,
  MapPin,
  Pin,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { motion } from "motion/react";

import { CARD_SHELL } from "@/components/ui/card";

import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeadingRhythm, landingIntroRhythm, landingSectionTitleClass } from "../typography";

const POINT_KEYS = ["location", "private", "links", "pins"] as const;

const POINT_VISUALS: Record<
  (typeof POINT_KEYS)[number],
  { icon: LucideIcon; className: string }
> = {
  location: {
    icon: MapPin,
    className: "bg-[var(--purple-08)] text-[var(--purple-600)]",
  },
  private: {
    icon: LockKeyhole,
    className: "bg-[var(--accent-sky-bg)] text-[var(--accent-sky)]",
  },
  links: {
    icon: Link2,
    className: "bg-[var(--info-bg)] text-[var(--info-600)]",
  },
  pins: {
    icon: Pin,
    className: "bg-[var(--accent-tangerine-bg)] text-[var(--accent-tangerine-text)]",
  },
};

/** 文档知识区：位置模型、纯链接与个人置顶，不暗示实时协同或版本历史。 */
export function DocumentsSection() {
  const t = useTranslations("landing");
  const locale = useLocale();

  return (
    <section
      id="documents"
      data-testid="landing-documents"
      className="scroll-mt-16 overflow-hidden border-y border-[var(--border-subtle)] bg-[var(--surface-subtle)]"
    >
      <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20 lg:py-24">
        <div
          data-testid="documents"
          className="grid items-center gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16"
        >
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-80px" }}
          >
            <motion.p
              variants={fadeUp}
              className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--purple-600)]"
            >
              {t("documents.label")}
            </motion.p>
            <motion.h2
              variants={fadeUp}
              className={`mt-3 text-balance ${landingSectionTitleClass} font-extrabold text-[var(--ink-900)] ${landingHeadingRhythm(locale, "leading-[1.1] tracking-[-0.03em]")}`}
            >
              {t("documents.title")}
            </motion.h2>
            <motion.p
              variants={fadeUp}
              className={`max-w-[500px] text-base text-[var(--ink-500)] ${landingIntroRhythm(locale)}`}
            >
              {t("documents.copy")}
            </motion.p>

            <motion.div variants={fadeUp} className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {POINT_KEYS.map((key) => {
                const visual = POINT_VISUALS[key];
                const Icon = visual.icon;
                return (
                  <div
                    key={key}
                    data-document-point={key}
                    className="flex items-start gap-3"
                  >
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-pill)] ${visual.className}`}
                    >
                      <Icon aria-hidden="true" className="size-4" />
                    </span>
                    <div>
                      <h3 className="text-[14px] font-bold text-[var(--ink-900)]">
                        {t(`documents.points.${key}.title`)}
                      </h3>
                      <p className="mt-1 text-[13px] leading-[1.65] text-[var(--ink-500)]">
                        {t(`documents.points.${key}.body`)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </motion.div>
          </motion.div>

          <motion.div
            variants={fadeUp}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-80px" }}
            className="relative mx-auto w-full max-w-[540px] lg:max-w-none"
          >
            <div
              aria-hidden="true"
              className="absolute inset-4 translate-x-4 translate-y-4 rounded-[var(--radius-panel)] border border-[var(--purple-14)] bg-[var(--purple-08)]"
            />
            <article
              data-testid="document-preview"
              className={`${CARD_SHELL} relative p-5 shadow-[var(--shadow-popover)] sm:p-7`}
            >
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--ink-500)]">
                  <FileText aria-hidden="true" className="size-4 text-[var(--purple-600)]" />
                  {t("documents.preview.label")}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--purple-08)] px-2.5 py-1 text-[11px] font-bold text-[var(--purple-700)]">
                  <MapPin aria-hidden="true" className="size-3" />
                  {t("documents.preview.location")}
                </span>
              </div>

              <h3 className="mt-6 text-[24px] font-extrabold tracking-[-0.025em] text-[var(--ink-900)] sm:text-[28px]">
                {t("documents.preview.title")}
              </h3>
              <div className="my-5 h-px bg-[var(--border-subtle)]" />
              <p className="text-[15px] font-bold text-[var(--ink-900)]">
                {t("documents.preview.heading")}
              </p>
              <p className="mt-2 text-[14px] leading-[1.75] text-[var(--ink-500)]">
                {t("documents.preview.body")}
              </p>

              <div className="mt-7 flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-5">
                <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-700)]">
                  <ListChecks aria-hidden="true" className="size-3.5 text-[var(--info-600)]" />
                  {t("documents.preview.linkedTask")}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-700)]">
                  <FolderKanban aria-hidden="true" className="size-3.5 text-[var(--purple-600)]" />
                  {t("documents.preview.linkedProject")}
                </span>
              </div>
            </article>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
