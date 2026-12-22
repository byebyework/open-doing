"use client";

import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BrandMark } from "@/components/ui/BrandMark";
import { LanguageSwitch } from "@/features/landing/components/LanguageSwitch";
import type { AppLocale } from "@open-doing/core/i18n/config";

export interface AuthShellProps {
  locale: AppLocale;
  backHomeLabel: string;
  brandHomeLabel: string;
  children: ReactNode;
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function Orbit() {
  return (
    <svg
      viewBox="0 0 1120 720"
      fill="none"
      aria-hidden="true"
      data-auth-orbit
      className="h-auto w-full overflow-visible"
    >
      <defs>
        <linearGradient
          id="auth-orbit-gradient"
          x1="210"
          y1="150"
          x2="900"
          y2="590"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="var(--auth-orbit-accent)" stopOpacity="0" />
          <stop offset="0.32" stopColor="var(--auth-orbit-accent)" />
          <stop offset="0.7" stopColor="var(--cyan-500)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--cyan-500)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <ellipse
        cx="560"
        cy="360"
        rx="493"
        ry="278"
        stroke="var(--auth-orbit)"
      />
      <ellipse
        cx="560"
        cy="360"
        rx="407"
        ry="327"
        transform="rotate(14 560 360)"
        stroke="var(--auth-orbit)"
        strokeOpacity="0.62"
      />
      <ellipse
        cx="560"
        cy="360"
        rx="536"
        ry="205"
        transform="rotate(-16 560 360)"
        stroke="var(--auth-orbit)"
        strokeOpacity="0.62"
      />
      <path
        d="M111 322C151 196 331 96 551 83C746 72 916 132 1001 228"
        stroke="url(#auth-orbit-gradient)"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <path
        d="M1009 474C956 596 786 666 590 665C410 664 253 604 172 516"
        stroke="url(#auth-orbit-gradient)"
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.65"
      />
      <circle cx="111" cy="322" r="3" fill="var(--purple-300)" />
      <circle cx="1009" cy="474" r="3" fill="var(--cyan-500)" />
      <path
        d="M557 76V88M563 76V88M1048 355H1060M1048 361H1060M174 624L182 616M178 628L186 620"
        stroke="var(--auth-orbit)"
        strokeWidth="1"
      />
    </svg>
  );
}

interface ContextCardProps {
  kind: "ai" | "project";
  label: string;
  title: string;
  meta: string;
  filledSegments: number;
}

function ContextCard({
  kind,
  label,
  title,
  meta,
  filledSegments,
}: ContextCardProps) {
  return (
    <aside
      aria-hidden="true"
      data-auth-context={kind}
      className="w-[202px] rounded-[var(--radius-card)] border p-3.5 backdrop-blur-xl"
      style={{
        background: "var(--auth-context-background)",
        borderColor: "var(--auth-context-border)",
        boxShadow: "var(--shadow-rest)",
      }}
    >
      <div className="flex items-center gap-1.5 font-mono text-[8px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-400)]">
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{
            background:
              kind === "ai" ? "var(--purple-600)" : "var(--cyan-500)",
          }}
        />
        {label}
      </div>
      <strong className="mt-2 block text-[12px] font-semibold tracking-[-0.01em] text-[var(--ink-700)]">
        {title}
      </strong>
      <p className="mt-1 text-[10px] leading-relaxed text-[var(--ink-500)]">
        {meta}
      </p>
      <div className="mt-2.5 flex gap-1" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <span
            key={index}
            className="h-[3px] flex-1 rounded-full"
            style={{
              background:
                index < filledSegments
                  ? kind === "ai"
                    ? "var(--purple-300)"
                    : "var(--cyan-500)"
                  : "var(--surface-inset)",
            }}
          />
        ))}
      </div>
    </aside>
  );
}

export function AuthShell({
  locale,
  backHomeLabel,
  brandHomeLabel,
  children,
}: AuthShellProps) {
  const pathname = usePathname();
  const t = useTranslations("auth");
  const reduceMotion = useReducedMotion() ?? false;
  const mode = pathname?.startsWith("/register") ? "register" : "login";
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    const node = contentRef.current;
    if (!node) return;

    const measure = () => setContentHeight(node.getBoundingClientRect().height);
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const panelWidth = mode === "register" ? 680 : 400;
  const panelHeight = reduceMotion || contentHeight === null ? "auto" : contentHeight;

  return (
    <div
      data-auth-mode={mode}
      className="relative isolate flex min-h-[100svh] flex-col overflow-x-clip"
      style={{ background: "var(--auth-page-background)" }}
    >
      <motion.header
        initial={reduceMotion ? false : { opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: EASE_OUT }}
        className="relative z-20 mx-auto flex w-full max-w-[1440px] items-center justify-between px-[18px] py-4 min-[480px]:px-6 min-[768px]:px-10 min-[768px]:py-[27px]"
      >
        <Link
          href="/"
          aria-label={brandHomeLabel}
          className="inline-flex min-h-9 items-center gap-2.5 text-[var(--ink-900)] outline-none focus-visible:rounded-[var(--radius-xs)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple-600)]"
        >
          <BrandMark className="h-[25px] w-[27px] min-[480px]:h-7 min-[480px]:w-7" />
          <span className="text-[13px] font-bold tracking-[-0.025em] min-[480px]:text-sm">
            Open Doing
          </span>
        </Link>

        <div className="flex items-center gap-2.5 min-[480px]:gap-5">
          <Link
            href="/"
            className="hidden min-h-9 items-center text-xs text-[var(--ink-500)] transition-colors duration-150 hover:text-[var(--purple-600)] focus-visible:rounded-[var(--radius-xs)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple-600)] min-[480px]:inline-flex"
          >
            {backHomeLabel}
          </Link>
          <LanguageSwitch language={locale} refreshAfterSwitch />
        </div>
      </motion.header>

      <main
        id="auth-main"
        className="relative z-10 mx-auto flex w-full max-w-[1240px] flex-1 items-start justify-center px-3.5 pb-16 pt-2 min-[480px]:px-5 min-[480px]:pt-5 min-[768px]:items-center min-[768px]:px-6 min-[768px]:pb-24"
      >
        <div
          className="pointer-events-none absolute left-1/2 top-[16%] -z-10 hidden w-[1120px] max-w-none -translate-x-1/2 opacity-70 min-[768px]:block"
          aria-hidden="true"
        >
          <Orbit />
        </div>
        <div
          className="pointer-events-none absolute left-1/2 top-[2%] -z-10 block w-[190vw] max-w-none -translate-x-1/2 opacity-60 min-[768px]:hidden"
          aria-hidden="true"
        >
          <Orbit />
        </div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: mode === "login" ? 1 : 0, x: mode === "login" ? 0 : -10 }}
          transition={{ duration: 0.45, delay: 0.08, ease: EASE_OUT }}
          className="pointer-events-none absolute left-[calc(50%-474px)] top-[31%] z-0 hidden min-[1200px]:block"
        >
          <ContextCard
            kind="ai"
            label={t("aiContextLabel")}
            title={t("aiContextTitle")}
            meta={t("aiContextMeta")}
            filledSegments={3}
          />
        </motion.div>
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: mode === "login" ? 1 : 0, x: mode === "login" ? 0 : 10 }}
          transition={{ duration: 0.45, delay: 0.14, ease: EASE_OUT }}
          className="pointer-events-none absolute bottom-[22%] left-[calc(50%+274px)] z-0 hidden min-[1200px]:block"
        >
          <ContextCard
            kind="project"
            label={t("projectContextLabel")}
            title={t("projectContextTitle")}
            meta={t("projectContextMeta")}
            filledSegments={2}
          />
        </motion.div>

        <motion.section
          data-auth-panel
          initial={reduceMotion ? false : { opacity: 0, y: 14 }}
          animate={{ width: panelWidth, height: panelHeight, opacity: 1, y: 0 }}
          transition={{
            duration: reduceMotion ? 0 : 0.42,
            ease: EASE_OUT,
            opacity: { duration: reduceMotion ? 0 : 0.24 },
          }}
          onAnimationStart={() => setResizing(true)}
          onAnimationComplete={() => setResizing(false)}
          className="relative z-[1] w-full max-w-full rounded-[var(--radius-panel)] border backdrop-blur-2xl"
          style={{
            background: "var(--auth-card-background)",
            borderColor: "var(--auth-card-border)",
            boxShadow: "var(--auth-card-shadow)",
            overflow: resizing && !reduceMotion ? "hidden" : "visible",
          }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-[var(--brand-gradient)] opacity-60"
          />
          <div ref={contentRef} className="px-6 py-6 min-[480px]:px-7 min-[768px]:px-8 min-[768px]:py-7">
            <motion.div
              key={mode}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.28, ease: EASE_OUT }}
            >
              {children}
            </motion.div>
          </div>
        </motion.section>
      </main>
    </div>
  );
}
