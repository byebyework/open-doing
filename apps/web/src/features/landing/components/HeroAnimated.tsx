"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";
import type { Variants } from "motion/react";
import {
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
} from "motion/react";
import type { AppLocale } from "@open-doing/core/i18n/config";

import { Button } from "@/components/ui/shadcn/button";

import dashboardShot from "../assets/dashboard.png";
import { fadeUp, staggerContainer } from "../motion-presets";
import { landingHeroTitleClass } from "../typography";

/** 首屏文案（RSC 外壳从 `landing.*` 读取后以可序列化 props 传入）。 */
export interface HeroCopy {
  badge: string;
  title: string;
  subtitle: string;
  ctaStart: string;
  ctaWorkflow: string;
  trust: string;
  mcpReady: string;
  command: string;
  dashboardAlt: string;
  reminderCard: string;
  aiCard: string;
  consoleTitle: string;
  metricProjects: string;
  metricProjectsValue: string;
  metricDue: string;
  metricDueValue: string;
  metricDone: string;
  metricDoneValue: string;
  taskLabel: string;
  taskStatus: string;
  taskDue: string;
  aiViaMcp: string;
  aiTools: string;
  aiBounds: string;
  hudTeamLoad: string;
  hudTeamLoadValue: string;
  hudDocuments: string;
  hudDocumentsValue: string;
  hudVirtualTeam: string;
  hudVirtualValue: string;
}

export interface HeroAnimatedProps {
  copy: HeroCopy;
  locale: AppLocale;
}

const deckEnter: Variants = {
  hidden: { opacity: 0, y: 36 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 90, damping: 18, delay: 0.16 },
  },
};

const cardEnter: Variants = {
  hidden: { opacity: 0, scale: 0.86, y: 14 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { type: "spring", stiffness: 190, damping: 17, delay: 0.52 },
  },
};

const SECTION_GLOW_STYLE = {
  backgroundImage:
    "radial-gradient(circle at 5% 0%, color-mix(in srgb, var(--purple-600) 12%, transparent), transparent 30%), radial-gradient(circle at 90% 15%, color-mix(in srgb, var(--cyan-500) 12%, transparent), transparent 32%)",
} as const;

/** 命令保持原始字符串；仅给命令名和授权参数上色，不插入额外字符。 */
function CommandText({ command }: { command: string }) {
  const commandEnd = command.indexOf(" ");
  const headerStart = command.indexOf("--header");

  if (commandEnd < 1 || headerStart <= commandEnd) return command;

  return (
    <>
      <span className="font-bold text-[var(--purple-100)]">
        {command.slice(0, commandEnd)}
      </span>
      {command.slice(commandEnd, headerStart)}
      <span className="text-[var(--cyan-500)]">
        {command.slice(headerStart)}
      </span>
    </>
  );
}

/**
 * 原型中的 AI 指挥台：双栏排版、渐变下半句、透视产品 console、两张工作卡
 * 和三个数据 HUD。移动端收起 HUD 与倾斜，浮卡回到安全布局。
 */
export function HeroAnimated({ copy, locale }: HeroAnimatedProps) {
  const facts = copy.trust.split(" · ");
  const titleMatch = copy.title.match(/^([\s\S]*?[，,])(\s*)([\s\S]*)$/);
  const titleLead = titleMatch?.[1] ?? copy.title;
  const titleSpace = titleMatch?.[2] ?? "";
  const titleAccent = titleMatch?.[3];

  const deckRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: deckRef,
    offset: ["start start", "end start"],
  });
  const parallaxY = useMotionValue(0);

  useMotionValueEvent(scrollYProgress, "change", (progress) => {
    if (!reduceMotion) parallaxY.set(20 - progress * 40);
  });

  useEffect(() => {
    if (reduceMotion) parallaxY.set(0);
  }, [parallaxY, reduceMotion]);

  const metrics = [
    { label: copy.metricProjects, value: copy.metricProjectsValue },
    { label: copy.metricDue, value: copy.metricDueValue },
    { label: copy.metricDone, value: copy.metricDoneValue },
  ];

  const huds = [
    {
      key: "load",
      label: copy.hudTeamLoad,
      value: copy.hudTeamLoadValue,
      className: "left-[-20px] top-10",
      delay: 0.4,
      barWidth: "82%",
    },
    {
      key: "documents",
      label: copy.hudDocuments,
      value: copy.hudDocumentsValue,
      className: "bottom-5 left-[-10px]",
      delay: 0.8,
      barWidth: "66%",
    },
    {
      key: "virtual",
      label: copy.hudVirtualTeam,
      value: copy.hudVirtualValue,
      className: "bottom-[-14px] left-[24%]",
      delay: 1.2,
      barWidth: "42%",
    },
  ];

  return (
    <section
      id="hero"
      data-testid="landing-hero"
      className="relative overflow-hidden bg-[var(--surface-white)]"
      style={SECTION_GLOW_STYLE}
    >
      <div className="relative mx-auto grid max-w-[1120px] gap-12 px-4 pb-16 pt-12 sm:px-6 sm:pb-20 sm:pt-16 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:items-center lg:gap-[42px] lg:pb-[76px] lg:pt-[92px]">
        <motion.div
          data-testid="hero-offer"
          variants={staggerContainer}
          initial="hidden"
          animate="visible"
          className="relative z-20 max-w-[540px]"
        >
          <motion.span
            variants={fadeUp}
            className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--purple-100)] px-3 py-1.5 text-[11px] font-extrabold tracking-[0.06em] text-[var(--purple-700)]"
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-[var(--cyan-500)]"
            />
            {copy.badge}
          </motion.span>

          <motion.h1
            variants={fadeUp}
            aria-label={copy.title.replaceAll("\n", " ")}
            className={`mt-5 text-balance ${landingHeroTitleClass} font-extrabold text-[var(--ink-900)] ${
              locale === "zh"
                ? "leading-[1.18] tracking-[-0.012em]"
                : "leading-[1.07] tracking-[-0.036em]"
            }`}
          >
            {titleAccent ? (
              <>
                <span className="block">
                  {titleLead.split("\n").map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </span>
                {titleSpace ? " " : null}
                <span
                  data-hero-title-accent
                  className="block bg-[image:var(--brand-gradient)] bg-clip-text text-transparent"
                >
                  {titleAccent.split("\n").map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </span>
              </>
            ) : (
              titleLead
            )}
          </motion.h1>

          <motion.p
            variants={fadeUp}
            className={`max-w-[440px] text-[var(--ink-500)] ${
              locale === "zh"
                ? "mt-6 text-[15px] leading-[1.85] tracking-[0.01em]"
                : "mt-5 text-base leading-[1.72]"
            }`}
          >
            {copy.subtitle}
          </motion.p>

          <motion.div
            variants={fadeUp}
            className="mt-[30px] flex flex-wrap items-center gap-2.5"
          >
            <Button
              asChild
              variant="gradient"
              size="lg"
              className="h-[50px] rounded-[var(--radius-pill)] px-6 text-[15px] font-bold shadow-[0_16px_34px_color-mix(in_srgb,var(--purple-600)_22%,transparent)]"
            >
              <Link href="/register" data-testid="landing-register-hero">
                {copy.ctaStart}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="h-[50px] rounded-[var(--radius-pill)] border-[var(--border-strong)] bg-[var(--surface-white)] px-5 text-[15px] font-semibold text-[var(--ink-700)]"
            >
              <Link href="#workflow">
                <ArrowDown aria-hidden="true" className="size-4" />
                {copy.ctaWorkflow}
              </Link>
            </Button>
          </motion.div>

          <motion.ul
            variants={fadeUp}
            className="mt-7 flex flex-wrap gap-2"
            aria-label={copy.trust}
          >
            {facts.map((fact) => (
              <li
                key={fact}
                className="rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--surface-white)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-500)]"
              >
                {fact}
              </li>
            ))}
          </motion.ul>
        </motion.div>

        <motion.div
          ref={deckRef}
          data-testid="hero-command-deck"
          style={{ y: parallaxY }}
          className="relative z-10 mt-2 lg:mt-0 lg:h-[520px] lg:[perspective:1000px]"
        >
          <motion.div
            variants={deckEnter}
            initial="hidden"
            animate="visible"
            className="relative lg:absolute lg:inset-0"
          >
            <div className="pointer-events-none lg:absolute lg:right-0 lg:top-0 lg:w-[76%]">
              <div
                data-testid="hero-visual-frame"
                className="relative aspect-[16/9] w-full overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-default)] bg-[var(--surface-subtle)] shadow-[var(--shadow-modal)] lg:[transform:perspective(1000px)_rotateY(-12deg)_rotateX(6deg)]"
              >
                <Image
                  src={dashboardShot}
                  alt={copy.dashboardAlt}
                  fill
                  priority
                  loading="eager"
                  sizes="(min-width: 1024px) 440px, 92vw"
                  className="object-cover object-top"
                />
              </div>
            </div>

            <div className="mt-4 lg:absolute lg:left-[5%] lg:top-[25%] lg:mt-0 lg:w-[78%]">
              <div
                data-testid="hero-console"
                className="rounded-[var(--radius-panel)] border border-[var(--border-default)] bg-[var(--surface-white)] p-4 shadow-[var(--shadow-modal)] sm:p-[18px] lg:[transform:perspective(1000px)_rotateY(-12deg)_rotateX(6deg)]"
              >
                <div className="flex items-center justify-between gap-3 text-[9px] font-extrabold tracking-[0.07em] text-[var(--ink-500)] sm:text-[11px]">
                  <span className="min-w-0 truncate">{copy.consoleTitle}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[var(--success-600)]">
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-[var(--success-500)]"
                    />
                    {copy.mcpReady}
                  </span>
                </div>

                <div className="my-[15px] grid grid-cols-3 gap-2">
                  {metrics.map((metric) => (
                    <div
                      key={metric.label}
                      data-hero-metric={metric.label}
                      className="rounded-[var(--radius-card)] bg-[var(--surface-subtle)] px-2.5 py-2.5 sm:px-3"
                    >
                      <span className="block truncate text-[9px] font-medium text-[var(--ink-500)] sm:text-[10px]">
                        {metric.label}
                      </span>
                      <strong className="mt-0.5 block text-[20px] font-extrabold leading-tight tracking-[-0.03em] text-[var(--ink-900)] [font-variant-numeric:tabular-nums] sm:text-[25px]">
                        {metric.value}
                      </strong>
                    </div>
                  ))}
                </div>

                <div className="rounded-[var(--radius-card)] bg-[var(--ink-900)] px-3 py-3 text-[var(--surface-white)]">
                  <code
                    data-testid="hero-mcp-command"
                    className="block whitespace-pre-wrap break-words font-mono text-[10px] leading-[1.75] sm:text-[12px]"
                  >
                    <CommandText command={copy.command} />
                  </code>
                </div>
              </div>
            </div>
          </motion.div>

          <div className="pointer-events-none relative z-20 mt-4 grid gap-3 sm:grid-cols-2 lg:absolute lg:inset-0 lg:mt-0 lg:block">
            <motion.div
              data-hero-float="task"
              variants={cardEnter}
              initial="hidden"
              animate="visible"
              className="lg:absolute lg:-right-[14px] lg:-top-[6px] lg:w-[190px]"
            >
              <div className="lg:rotate-[8deg]">
                <motion.div
                  animate={{ y: [0, -10, 0] }}
                  transition={{
                    duration: 5.4,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                  className="rounded-[15px] border border-[var(--border-default)] bg-[var(--surface-white)] p-3.5 shadow-[var(--shadow-modal)]"
                >
                  <span className="block text-[9px] font-extrabold tracking-[0.08em] text-[var(--purple-600)]">
                    {copy.taskLabel}
                  </span>
                  <strong
                    data-testid="hero-reminder"
                    className="mt-1 block text-[14px] leading-snug tracking-[-0.01em] text-[var(--ink-900)]"
                  >
                    {copy.reminderCard}
                  </strong>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-[var(--radius-pill)] bg-[var(--purple-100)] px-2 py-0.5 text-[8px] font-extrabold text-[var(--purple-700)]">
                      {copy.taskStatus}
                    </span>
                    <span className="rounded-[var(--radius-pill)] bg-[var(--info-bg)] px-2 py-0.5 text-[8px] font-extrabold text-[var(--info-600)]">
                      {copy.taskDue}
                    </span>
                  </div>
                </motion.div>
              </div>
            </motion.div>

            <motion.div
              data-hero-float="ai"
              variants={cardEnter}
              initial="hidden"
              animate="visible"
              className="lg:absolute lg:-right-1 lg:bottom-[6px] lg:w-[190px]"
            >
              <div className="lg:rotate-[-6deg]">
                <motion.div
                  animate={{ y: [0, 10, 0] }}
                  transition={{
                    duration: 6.1,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                  className="rounded-[15px] border border-[var(--border-default)] bg-[var(--surface-white)] p-3.5 shadow-[var(--shadow-modal)]"
                >
                  <span className="block text-[9px] font-extrabold tracking-[0.08em] text-[var(--purple-600)]">
                    {copy.aiViaMcp}
                  </span>
                  <strong
                    data-testid="hero-ai"
                    className="mt-1 block text-[14px] leading-snug tracking-[-0.01em] text-[var(--ink-900)]"
                  >
                    {copy.aiCard}
                  </strong>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-[var(--radius-pill)] bg-[var(--purple-100)] px-2 py-0.5 text-[8px] font-extrabold text-[var(--purple-700)]">
                      {copy.aiTools}
                    </span>
                    <span className="rounded-[var(--radius-pill)] bg-[var(--info-bg)] px-2 py-0.5 text-[8px] font-extrabold text-[var(--info-600)]">
                      {copy.aiBounds}
                    </span>
                  </div>
                </motion.div>
              </div>
            </motion.div>

            {huds.map((hud) => (
              <motion.div
                key={hud.key}
                data-hero-hud={hud.key}
                data-hero-float={hud.key}
                variants={cardEnter}
                initial="hidden"
                animate="visible"
                className={`absolute z-10 hidden w-[138px] rounded-[15px] border border-[var(--border-default)] bg-[var(--surface-white)] p-3 shadow-[var(--shadow-modal)] lg:block ${hud.className}`}
              >
                <motion.div
                  animate={{ y: [0, -6, 0] }}
                  transition={{
                    duration: 5,
                    repeat: Infinity,
                    ease: "easeInOut",
                    delay: hud.delay,
                  }}
                >
                  <span className="block text-[9px] font-bold tracking-[0.08em] text-[var(--ink-500)]">
                    {hud.label}
                  </span>
                  <strong className="mt-0.5 block text-[24px] font-extrabold leading-tight tracking-[-0.03em] text-[var(--ink-900)] [font-variant-numeric:tabular-nums]">
                    {hud.value}
                  </strong>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-[var(--radius-pill)] bg-[var(--surface-inset)]">
                    <span
                      className="block h-full rounded-[var(--radius-pill)] bg-[image:var(--brand-gradient)]"
                      style={{ width: hud.barWidth }}
                    />
                  </div>
                </motion.div>
              </motion.div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
