"use client";

import { PanelRightIcon } from "lucide-react";
import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { Children, useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/shadcn/button";
import { OD_EASE } from "@/components/ui/overlay-motion";

export interface ProjectDetailLayoutProps {
  /** 右侧栏内容（Properties + Milestones 卡）。 */
  sidebar: ReactNode;
  /** 主列内容（概览面板）。 */
  children: ReactNode;
  /**
   * 主列内容的换页 key（tab 切换传 `tab`）：只重挂主列做入场，
   * 侧栏是常驻 chrome 不随 tab 重放级联。
   */
  mainKey?: string;
  /**
   * reading = 概览/动态等阅读型内容，侧栏收起后保持 976px 居中列；
   * data = 任务表等数据工作台，使用全宽数据面，避免表格被居中缩窄。
   */
  width?: "reading" | "data";
  /** Tab 行由页面注入；侧栏开关与 Tab 共享同一工具行。 */
  tabs?: ReactNode;
}

const SIDEBAR_HIDDEN_KEY = "project-detail-sidebar-hidden";

/** 主列与侧栏卡片入场：与站内动效语言一致（快、克制、无过冲）。 */
const VIEW_TRANSITION = { duration: 0.2, ease: OD_EASE.decelerate };

/** 侧栏卡片级联间隔：Properties → Milestones → Progress 依次入场。 */
const SIDEBAR_STAGGER = 0.04;

/**
 * 详情页布局（对照 Linear 实测口径）：右上角切换按钮瞬时收起/展开右侧栏，
 * 状态持久化到 localStorage。布局级切换不做动画（Linear 同款哲学：
 * 动效只留给轻交互），reduced-motion 用户无差异成本。
 *
 * 动效范围：主列与侧栏卡片首次挂载级联入场；收起/展开本身保持瞬时。
 */
export function ProjectDetailLayout({ sidebar, children, mainKey, width = "reading", tabs }: ProjectDetailLayoutProps) {
  const t = useTranslations("projects");
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_HIDDEN_KEY, hidden ? "1" : "0");
    } catch {
      /* 隐私模式等 localStorage 不可用：仅状态不持久化 */
    }
  }, [hidden]);

  const main = (
    <motion.div
      key={mainKey}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={VIEW_TRANSITION}
      className="min-w-0"
    >
      {children}
    </motion.div>
  );

  const toggle = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-testid="sidebar-toggle"
      aria-label={t("sidebarToggle")}
      aria-pressed={!hidden}
      onClick={() => setHidden((current) => !current)}
    >
      <PanelRightIcon className="size-4" aria-hidden="true" />
    </Button>
  );

  return (
    <div>
      {tabs ? (
        <div className="mt-4 mb-5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">{tabs}</div>
          <div className="flex size-9 shrink-0 items-center justify-center">{toggle}</div>
        </div>
      ) : (
        <div className="flex justify-end">{toggle}</div>
      )}
      {hidden ? (
        width === "reading" ? (
          // WHY: 976 = 容器1320 − 侧栏320 − gap24，与侧栏展开时阅读主列同宽；
          // 收起后评论/概述等阅读内容保持稳定行宽。任务表走 data 分支全宽。
          <div className="mx-auto min-w-0 max-w-[976px]">{main}</div>
        ) : (
          <div className="min-w-0">{main}</div>
        )
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
          {main}
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...VIEW_TRANSITION, delay: SIDEBAR_STAGGER }}
            className="relative z-20 flex flex-col gap-4 self-start lg:sticky lg:top-4"
            // WHY: 任务表吸顶表头是页面级 z-10，侧栏列必须压过它——滚动时表头从属性卡片下方滑过。
          >
            {Children.map(sidebar, (card, index) => (
              <motion.div
                key={index}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: OD_EASE.decelerate, delay: SIDEBAR_STAGGER * (index + 1) }}
              >
                {card}
              </motion.div>
            ))}
          </motion.div>
        </div>
      )}
    </div>
  );
}
