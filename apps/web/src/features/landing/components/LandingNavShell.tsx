"use client";

import { motion, useReducedMotion } from "motion/react";
import { useSyncExternalStore, type ReactNode } from "react";

const SCROLLED_THRESHOLD = 24;

function subscribeToScroll(onChange: () => void) {
  window.addEventListener("scroll", onChange, { passive: true });
  return () => window.removeEventListener("scroll", onChange);
}

function getScrollSnapshot() {
  return window.scrollY > SCROLLED_THRESHOLD;
}

function getServerScrollSnapshot() {
  return false;
}

function subscribeToResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function getViewportWidth() {
  return document.documentElement.clientWidth;
}

function getServerViewportWidth() {
  return 0;
}

export interface LandingNavShellProps {
  children: ReactNode;
}

/**
 * 吸顶导航的滚动外壳。外层固定 64px 高度，避免滚动时导航在文档流中的
 * 高度变化把下方内容顶动；同一个背景表面在全宽顶栏与悬浮胶囊之间连续
 * 改变宽度、高度、位置和圆角，底部分隔线与胶囊描边/阴影交叉淡入淡出。
 * useSyncExternalStore 的服务端快照固定为未滚动 / 视口宽度 0，
 * 保证 SSR 与首次水合一致，同时能接住在页面加载前已经发生的滚动恢复。
 */
export function LandingNavShell({ children }: LandingNavShellProps) {
  const scrolled = useSyncExternalStore(
    subscribeToScroll,
    getScrollSnapshot,
    getServerScrollSnapshot,
  );
  const viewportWidth = useSyncExternalStore(
    subscribeToResize,
    getViewportWidth,
    getServerViewportWidth,
  );
  const reduceMotion = useReducedMotion();
  const transition = reduceMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 240, damping: 28, mass: 0.9 };
  const width =
    viewportWidth > 0
      ? scrolled
        ? Math.min(1120, viewportWidth - 16)
        : viewportWidth
      : "100%";

  return (
    <header
      data-testid="landing-nav"
      data-scrolled={scrolled}
      className="sticky top-0 z-30 h-16"
    >
      <motion.div
        aria-hidden="true"
        data-testid="landing-nav-pill"
        initial={false}
        animate={{
          top: scrolled ? 8 : 0,
          height: scrolled ? 48 : 64,
          width,
          borderRadius: scrolled ? 24 : 0,
        }}
        transition={transition}
        style={{ x: "-50%" }}
        className="pointer-events-none absolute left-1/2 top-0 h-16 w-full bg-(--surface-white)/85 backdrop-blur-xl"
      >
        <motion.div
          initial={false}
          animate={{ opacity: scrolled ? 1 : 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.18 }}
          className="absolute inset-0 rounded-[inherit] border border-[var(--border-default)] shadow-[var(--shadow-card-hover)]"
        />
      </motion.div>
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={{ opacity: scrolled ? 0 : 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.18 }}
        className="absolute inset-x-0 bottom-0 h-px bg-[var(--border-default)]"
      />
      <div className="relative z-10 mx-auto flex h-16 max-w-[1120px] items-center gap-3 px-5 sm:gap-6 sm:px-6">
        {children}
      </div>
    </header>
  );
}
