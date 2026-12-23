"use client";

import { Clock3, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { motion } from "motion/react";

import { CARD_SHELL } from "@/components/ui/card";

import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeadingRhythm, landingIntroRhythm, landingSectionTitleClass } from "../typography";

const MEMBER_KEYS = ["human", "ai", "developer"] as const;

const SECTION_GLOW_STYLE = {
  backgroundImage:
    "radial-gradient(560px 360px at 92% 20%, color-mix(in srgb, var(--cyan-500) 9%, transparent), transparent 72%), radial-gradient(480px 340px at 8% 80%, color-mix(in srgb, var(--purple-600) 8%, transparent), transparent 72%)",
} as const;

/** 虚拟团队是明确标注“即将上线”的未来方向，不伪装成当前可用能力。 */
export function VirtualTeamsSection() {
  const t = useTranslations("landing");
  const locale = useLocale();

  return (
    <section
      id="future"
      data-testid="landing-virtual-teams"
      className="relative scroll-mt-16 overflow-hidden bg-[var(--surface-white)]"
      style={SECTION_GLOW_STYLE}
    >
      <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20 lg:py-28">
        <div className="grid items-center gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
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
              {t("virtualTeams.label")}
            </motion.p>
            <motion.h2
              variants={fadeUp}
              className={`mt-3 max-w-[520px] text-balance ${landingSectionTitleClass} font-extrabold text-[var(--ink-900)] ${landingHeadingRhythm(locale, "leading-[1.1] tracking-[-0.03em]")}`}
            >
              {t("virtualTeams.title")}
            </motion.h2>
            <motion.p
              variants={fadeUp}
              className={`max-w-[500px] text-base text-[var(--ink-500)] ${landingIntroRhythm(locale)}`}
            >
              {t("virtualTeams.copy")}
            </motion.p>
            <motion.div variants={fadeUp}>
              <span className="mt-7 inline-flex items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--purple-14)] bg-[var(--purple-08)] px-3.5 py-2 text-[12px] font-bold text-[var(--purple-700)]">
                <Clock3 aria-hidden="true" className="size-3.5" />
                <span data-testid="virtual-team-status">
                  {t("virtualTeams.status")}
                </span>
              </span>
            </motion.div>
          </motion.div>

          <motion.div
            data-testid="future"
            variants={staggerContainer}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-60px" }}
            className="grid gap-3 sm:grid-cols-3 sm:gap-4"
          >
            {MEMBER_KEYS.map((key) => {
              const name = t(`virtualTeams.members.${key}.name`);
              const role = t(`virtualTeams.members.${key}.role`);
              const isAi = key === "ai";
              const initial = Array.from(name.trim())[0] ?? "";

              return (
                <motion.article
                  key={key}
                  variants={fadeUp}
                  data-virtual-member={key}
                  className={`${CARD_SHELL} flex min-h-[184px] flex-col p-5 ${
                    isAi
                      ? "border-dashed border-[var(--purple-30)] bg-[var(--purple-08)] sm:-translate-y-4"
                      : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-11 items-center justify-center rounded-[var(--radius-pill)] text-[16px] font-extrabold ${
                      isAi
                        ? "bg-[var(--purple-600)] text-[var(--surface-white)]"
                        : "bg-[var(--surface-cool)] text-[var(--purple-700)]"
                    }`}
                  >
                    {isAi ? <Sparkles className="size-5" /> : initial}
                  </span>
                  <h3 className="mt-5 text-[16px] font-bold text-[var(--ink-900)]">
                    {name}
                  </h3>
                  <p className="mt-1 text-[12px] leading-[1.6] text-[var(--ink-500)]">
                    {role}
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
