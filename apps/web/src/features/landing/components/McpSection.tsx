"use client";

import {
  Check,
  FileLock2,
  KeyRound,
  ShieldCheck,
  Terminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { motion } from "motion/react";

import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeadingRhythm, landingIntroRhythm, landingSectionTitleClass } from "../typography";

const POINT_KEYS = ["tools", "bounds", "documents"] as const;
const WORKFLOW_KEYS = ["read", "act", "review"] as const;
const SECURITY_KEYS = [
  "teamBound",
  "tools",
  "whitelist",
  "privateDocuments",
  "notFound",
] as const;

const POINT_ICONS: Record<(typeof POINT_KEYS)[number], LucideIcon> = {
  tools: Wrench,
  bounds: KeyRound,
  documents: FileLock2,
};

const SECTION_GLOW_STYLE = {
  backgroundImage:
    "radial-gradient(680px 480px at 88% 8%, color-mix(in srgb, var(--purple-600) 38%, transparent), transparent 70%), radial-gradient(520px 380px at 4% 92%, color-mix(in srgb, var(--cyan-500) 16%, transparent), transparent 72%)",
} as const;

/** MCP 深紫高潮区：能力、连接命令与授权边界在同一叙事组中。 */
export function McpSection() {
  const t = useTranslations("landing");
  const locale = useLocale();
  const command = t.raw("mcp.command.value") as string;

  return (
    <section
      id="mcp"
      data-testid="landing-mcp"
      className="relative scroll-mt-16 overflow-hidden bg-[var(--purple-900)] text-[var(--surface-white)]"
      style={SECTION_GLOW_STYLE}
    >
      <div className="relative mx-auto max-w-[1120px] px-4 py-16 sm:px-6 sm:py-20 lg:py-28">
        <div
          data-testid="mcp"
          className="grid gap-12 lg:grid-cols-[1.02fr_0.98fr] lg:items-start lg:gap-14"
        >
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-80px" }}
          >
            <motion.p
              variants={fadeUp}
              className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--cyan-500)]"
            >
              {t("mcp.label")}
            </motion.p>
            <motion.h2
              variants={fadeUp}
              className={`mt-3 max-w-[580px] text-balance ${landingSectionTitleClass} font-extrabold text-[var(--surface-white)] ${landingHeadingRhythm(locale, "leading-[1.08] tracking-[-0.035em]")}`}
            >
              {t("mcp.title")}
            </motion.h2>
            <motion.p
              variants={fadeUp}
              className={`max-w-[560px] text-base text-[var(--purple-100)] opacity-75 ${landingIntroRhythm(locale, "mt-5 leading-[1.75]")}`}
            >
              {t("mcp.copy")}
            </motion.p>

            <motion.div variants={fadeUp} className="mt-9 grid gap-3">
              {POINT_KEYS.map((key) => {
                const Icon = POINT_ICONS[key];
                return (
                  <div
                    key={key}
                    data-mcp-point={key}
                    className="flex items-start gap-4 rounded-[var(--radius-card)] border border-[var(--purple-30)] bg-[var(--purple-14)] p-4 backdrop-blur-sm sm:p-5"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--purple-08)] text-[var(--cyan-500)]">
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <div>
                      <h3 className="text-[16px] font-bold text-[var(--surface-white)]">
                        {t(`mcp.points.${key}.title`)}
                      </h3>
                      <p className="mt-1 text-[13px] leading-[1.7] text-[var(--purple-100)] opacity-70">
                        {t(`mcp.points.${key}.body`)}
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
            className="lg:pt-14"
          >
            <div className="overflow-hidden rounded-[var(--radius-panel)] border border-[var(--purple-30)] bg-[var(--ink-900)] shadow-[var(--shadow-modal)]">
              <div className="flex items-center gap-2 border-b border-[var(--purple-30)] px-5 py-4">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-[var(--purple-55)]" />
                <span aria-hidden="true" className="size-2.5 rounded-full bg-[var(--cyan-35)]" />
                <span className="ml-2 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--purple-100)] opacity-70">
                  <Terminal aria-hidden="true" className="size-3.5" />
                  {t("mcp.command.label")}
                </span>
              </div>
              <div className="p-5 sm:p-6">
                <code
                  data-testid="mcp-command"
                  className="block whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.75] text-[var(--purple-100)]"
                >
                  {command}
                </code>
              </div>
            </div>

            <div className="mt-5 rounded-[var(--radius-panel)] border border-[var(--purple-30)] bg-[var(--purple-14)] p-5 sm:p-6">
              <h3 className="flex items-center gap-2.5 text-[15px] font-bold text-[var(--surface-white)]">
                <ShieldCheck
                  aria-hidden="true"
                  className="size-5 text-[var(--cyan-500)]"
                />
                {t("mcp.security.label")}
              </h3>
              <ul className="mt-4 space-y-3">
                {SECURITY_KEYS.map((key) => (
                  <li
                    key={key}
                    className="flex items-start gap-2.5 text-[13px] leading-[1.65] text-[var(--purple-100)] opacity-80"
                  >
                    <Check
                      aria-hidden="true"
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--cyan-500)]"
                    />
                    <span>{t(`mcp.security.items.${key}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </motion.div>
        </div>

        <motion.ol
          variants={staggerContainer}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-60px" }}
          className="mt-12 grid gap-6 border-t border-[var(--purple-30)] pt-10 sm:grid-cols-3 sm:gap-8 lg:mt-16"
        >
          {WORKFLOW_KEYS.map((key, index) => (
            <motion.li
              key={key}
              variants={fadeUp}
              data-mcp-workflow-step={key}
              className="flex items-start gap-4"
            >
              <span
                aria-hidden="true"
                className="font-mono text-[12px] font-bold leading-6 text-[var(--cyan-500)]"
              >
                {String(index + 1).padStart(2, "0")}
              </span>
              <div>
                <h3 className="text-[16px] font-bold text-[var(--surface-white)]">
                  {t(`mcp.workflow.${key}.title`)}
                </h3>
                <p className="mt-2 text-[13px] leading-[1.7] text-[var(--purple-100)] opacity-75">
                  {t(`mcp.workflow.${key}.body`)}
                </p>
              </div>
            </motion.li>
          ))}
        </motion.ol>
      </div>
    </section>
  );
}
