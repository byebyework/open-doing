"use client";

import { CheckIcon, ChevronDownIcon, TargetIcon } from "lucide-react";
import { motion, type Variants } from "motion/react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { OD_EASE, OD_MS } from "@/components/ui/overlay-motion";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { cn } from "@/lib/utils";

import {
  GANTT_SCALE_PILL_LAYOUT_ID,
  GanttControlsProvider,
  useGanttControls,
  type GanttControlsValue,
  type GanttStatusFilter,
} from "../gantt-controls-context";
import type { GanttScale } from "../gantt-layout";
import {
  ListFiltersProvider,
  type ListFiltersContextValue,
} from "../list-filters-context";
import { DEFAULT_LIST_FILTERS, type ListFilters } from "../sort-task-rows";
import { STATUS_KEYS } from "./SpaceKanban";
import {
  STATUS_OPTIONS,
  TaskListFilters,
  filterTriggerClass,
} from "./TaskListFilters";
import { TaskProjectFilter } from "./TaskProjectFilter";

/** 三视图标识：board=看板（SpaceKanban），list=列表（任务表格），gantt=甘特图（SpaceGantt）。 */
export type TasksView = "board" | "list" | "gantt";

export interface TasksViewTabsProps {
  /** RSC 从 `?view=` 解析出的初始视图（board 时参数缺省）。 */
  initialView: TasksView;
  /** 看板视图内容（RSC 传入；三面板常驻挂载，切走不卸载）。 */
  board: ReactNode;
  /** 列表视图内容（RSC 传入）。 */
  list: ReactNode;
  /** 甘特图视图内容（RSC 传入）。 */
  gantt: ReactNode;
  /** 项目池（RSC 传入）；项目筛选三视图常驻，本地筛选组仅列表激活时渲染。 */
  projects?: { id: string; name: string; slug: string }[];
  /** 项目进度（0~1，slug → 进度，团队空间）；透传 `TaskProjectFilter`。 */
  projectProgress?: Record<string, number>;
  /** 「全部项目」聚合进度；与 projectProgress 同时传入。 */
  allProjectsProgress?: number;
  /** 标签筛选选项（task 标签池切片）；缺省 / 空数组时不渲染标签下拉。 */
  tagOptions?: { id: string; name: string }[];
  /** 里程碑筛选选项（当前项目里程碑）；缺省 / 空数组时不渲染里程碑下拉。 */
  milestoneOptions?: { id: string; name: string }[];
  /** 空间范围筛选（如团队任务的全部 / 未指派）；位于主视图 Tab 上方。 */
  secondaryToolbar?: ReactNode;
}

/**
 * 激活指示胶囊的 layoutId：三枚 tab 共享，切换时胶囊从旧 tab 滑到新 tab
 * （先例 LanguageSwitch；transform 类动画，MotionConfig reducedMotion
 * "user" 下自动失效为瞬时定位）。
 */
const ACTIVE_PILL_LAYOUT_ID = "tasks-view-active-pill";

/**
 * 面板切行动效：active 归位淡入（OD_MS.overlayIn decelerate），inactive
 * 按方向 custom d 滑出淡出（OD_MS.popOut accelerate；d 取视图序
 * （board→list→gantt）的位移符号，d=+1 向左推进 / d=-1 向右回退）。
 * 三面板常驻，非激活面板再叠 inert + aria-hidden 挡交互与读屏。
 */
const panelVariants: Variants = {
  active: {
    opacity: 1,
    x: 0,
    transition: { duration: OD_MS.overlayIn / 1000, ease: OD_EASE.decelerate },
  },
  inactive: (d: number) => ({
    opacity: 0,
    x: -16 * d,
    transition: { duration: OD_MS.popOut / 1000, ease: OD_EASE.accelerate },
  }),
};

const TAB_META: Record<
  TasksView,
  { testid: string; panelId: string }
> = {
  board: { testid: "tasks-view-tab-board", panelId: "tasks-view-panel-board" },
  list: { testid: "tasks-view-tab-list", panelId: "tasks-view-panel-list" },
  gantt: { testid: "tasks-view-tab-gantt", panelId: "tasks-view-panel-gantt" },
};

/** 视图序：tab 渲染顺序、方向键游走与面板滑动方向共用同一数组。 */
const VIEW_ORDER: TasksView[] = ["board", "list", "gantt"];

const SCALES: GanttScale[] = ["week", "month", "quarter", "year"];

const SCALE_LABEL_KEYS: Record<
  GanttScale,
  "ganttScaleWeek" | "ganttScaleMonth" | "ganttScaleQuarter" | "ganttScaleYear"
> = {
  week: "ganttScaleWeek",
  month: "ganttScaleMonth",
  quarter: "ganttScaleQuarter",
  year: "ganttScaleYear",
};

/**
 * 甘特视图的 tab 行控件组（状态 → 项目 → 今天 → 刻度，对齐参考稿）：state
 * 归 TasksViewTabs 所有，经 GanttControlsContext 下发给 SpaceGantt 消费。
 * 项目筛选由调用方经 `projectFilter` 插入状态与今天之间——同一节点只在此
 * 或看板/列表分支渲染一次，不重复挂载。
 */
function GanttTabToolbar({ projectFilter }: { projectFilter?: ReactNode }) {
  const t = useTranslations("kanban");
  const tDate = useTranslations("date");
  const { scale, setScale, status, setStatus, todayScrollRef } =
    useGanttControls();
  const statusLabel =
    status === "all" ? t("filterAll") : t(STATUS_KEYS[status]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="gantt-status-filter"
            className={filterTriggerClass(status !== "all")}
          >
            <span className="text-[var(--ink-400)]">
              {t("filterStatusLabel")}
            </span>
            <span className="font-medium">{statusLabel}</span>
            <ChevronDownIcon aria-hidden className="size-3.5 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[132px]">
          <DropdownMenuItem
            data-testid="gantt-status-option-all"
            onSelect={() => setStatus("all")}
          >
            <span className="flex-1">{t("filterAll")}</span>
            {status === "all" ? (
              <CheckIcon aria-hidden className="size-3.5" />
            ) : null}
          </DropdownMenuItem>
          {STATUS_OPTIONS.map((option) => (
            <DropdownMenuItem
              key={option.value}
              data-testid={`gantt-status-option-${option.value}`}
              onSelect={() => setStatus(option.value)}
            >
              <span className="flex-1">{t(option.labelKey)}</span>
              {status === option.value ? (
                <CheckIcon aria-hidden className="size-3.5" />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {projectFilter}

      <button
        type="button"
        data-testid="gantt-today-button"
        onClick={() => todayScrollRef.current?.()}
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border border-transparent bg-[var(--color-primary-bg)] px-2.5 text-[13px] leading-none text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)]"
      >
        <TargetIcon aria-hidden className="size-3.5" />
        {tDate("today")}
      </button>

      <SegmentedControl
        ariaLabel={t("tabGantt")}
        layoutId={GANTT_SCALE_PILL_LAYOUT_ID}
        options={SCALES.map((key) => ({
          value: key,
          label: t(SCALE_LABEL_KEYS[key]),
          testId: `gantt-scale-${key}`,
        }))}
        value={scale}
        onValueChange={(next) => setScale(next as GanttScale)}
      />
    </>
  );
}

/**
 * 任务页看板 / 列表 / 甘特图三视图壳：分段控件 tablist（浅灰轨道 + 白色滑动指示
 * 胶囊，先例 LanguageSwitch）+ 常驻三面板。列表视图下 tab 行右侧挂本地
 * 筛选组（`TaskListFilters`，provider 包住三视图共享筛选 state）。切换纯客户端（URL replaceState
 * 记 `?view=list` / `?view=gantt`，看板删参回归默认），不触发 RSC 重取；键盘遵循 tabs
 * 惯例——roving tabindex，方向键切换且焦点随迁（游走到边界不回绕）。
 */
export function TasksViewTabs({
  initialView,
  board,
  list,
  gantt,
  projects,
  projectProgress,
  allProjectsProgress,
  tagOptions,
  milestoneOptions,
  secondaryToolbar,
}: TasksViewTabsProps) {
  const t = useTranslations("kanban");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [view, setView] = useState<TasksView>(initialView);
  const [dir, setDir] = useState(1); // 视图序位移符号：+1 向左推进 / -1 向右回退
  // 列表本地筛选 state 归容器所有：provider 包住三视图，切 tab 重置
  // （刷新自然归零）——本地快筛，不跨视图保留。
  const [filters, setFilters] = useState<ListFilters>(DEFAULT_LIST_FILTERS);
  const [ganttScale, setGanttScale] = useState<GanttScale>("month");
  const [ganttStatus, setGanttStatus] = useState<GanttStatusFilter>("all");

  const activeProject = projects?.find(
    (project) => project.slug === searchParams.get("project"),
  );

  function selectProject(slug: string | null) {
    const params = new URLSearchParams(searchParams);
    if (slug) {
      params.set("project", slug);
    } else {
      params.delete("project");
    }
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  const listProjectField = projects?.length
    ? {
        projects,
        activeSlug: activeProject?.slug ?? null,
        projectProgress,
        allProjectsProgress,
        onSelect: selectProject,
      }
    : undefined;
  const todayScrollRef = useRef<(() => void) | null>(null);

  // WHY: 里程碑选项是项目级的，而筛选 state 跨 ?project= 切换不重置——
  // 选项集合变了、旧 id 失效时必须回 all，否则行被幽灵 id 滤空且下拉
  // 可能已隐藏（无从清除）。渲染期派生同步（同 SpaceTaskTable filterKey）。
  const milestoneOptionList = milestoneOptions ?? [];
  if (
    filters.milestone !== "all" &&
    !milestoneOptionList.some((option) => option.id === filters.milestone)
  ) {
    setFilters((current) => ({ ...current, milestone: "all" }));
  }

  const filtersContext: ListFiltersContextValue = {
    filters,
    setFilter: (patch) => {
      setFilters((current) => ({ ...current, ...patch }));
    },
    tagOptions: tagOptions ?? [],
    milestoneOptions: milestoneOptions ?? [],
  };

  const ganttControls: GanttControlsValue = {
    scale: ganttScale,
    setScale: setGanttScale,
    status: ganttStatus,
    setStatus: setGanttStatus,
    todayScrollRef,
  };

  function switchTo(next: TasksView) {
    if (next === view) return;
    setDir(VIEW_ORDER.indexOf(next) > VIEW_ORDER.indexOf(view) ? 1 : -1);
    setView(next);
    if (next === "board") setFilters(DEFAULT_LIST_FILTERS);
    // URL 同步：list 记 ?view=list、gantt 记 ?view=gantt，board 回归默认（删参）；
    // 分页参数只对列表有意义，切到非列表视图时一并清掉，避免 `?page=3` 这类残留参数。
    const url = new URL(window.location.href);
    if (next === "board") {
      url.searchParams.delete("view");
    } else {
      url.searchParams.set("view", next);
    }
    if (next !== "list") {
      url.searchParams.delete("page");
      url.searchParams.delete("size");
    }
    window.history.replaceState(null, "", url);
  }

  const labels: Record<TasksView, string> = {
    board: t("tabBoard"),
    list: t("tabList"),
    gantt: t("tabGantt"),
  };
  const slots: Record<TasksView, ReactNode> = { board, list, gantt };

  return (
    <ListFiltersProvider value={filtersContext}>
      <GanttControlsProvider value={ganttControls}>
        <div
          ref={(node) => node?.setAttribute("data-hydrated", "true")}
          data-testid="tasks-view-tabs"
        >
          {secondaryToolbar ? (
            <div
              data-testid="tasks-view-secondary-toolbar"
              className="mb-2.5 flex min-w-0 flex-wrap items-center gap-2"
            >
              {secondaryToolbar}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
            <SegmentedControl
              semantics="tab"
              layoutId={ACTIVE_PILL_LAYOUT_ID}
              options={(Object.keys(TAB_META) as TasksView[]).map((key) => ({
                value: key,
                label: labels[key],
                testId: TAB_META[key].testid,
                id: TAB_META[key].testid,
                panelId: TAB_META[key].panelId,
              }))}
              value={view}
              onValueChange={(next) => switchTo(next as TasksView)}
            />
            {/* 右侧筛选组：项目筛选（URL 驱动）三视图常驻；列表视图追加
                状态 / 优先级本地筛选，甘特视图追加状态 / 今天 / 刻度控件
                （项目筛选插在状态与今天之间）。每个视图恰好渲染一个
                项目筛选节点；无项目池且视图为看板时整组不渲染。
                flex-wrap 让 375px 下筛选组折到 tab 行下方。 */}
            {projects?.length || view === "list" || view === "gantt" ? (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {view === "gantt" ? (
                  <GanttTabToolbar
                    projectFilter={
                      projects?.length ? (
                        <TaskProjectFilter
                          projects={projects}
                          projectProgress={projectProgress}
                          allProjectsProgress={allProjectsProgress}
                        />
                      ) : null
                    }
                  />
                ) : (
                  <>
                    {view === "list" ? (
                      <TaskListFilters
                        projectField={listProjectField}
                        align="right"
                      />
                    ) : null}
                    {view !== "list" && projects?.length ? (
                      <TaskProjectFilter
                        projects={projects}
                        projectProgress={projectProgress}
                        allProjectsProgress={allProjectsProgress}
                      />
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
          {/* 三面板常驻挂载：激活面板留在文档流，容器高度跟随激活视图；
              非激活面板 absolute 脱离布局高度（避免长列表把默认看板视图撑出
              大片空白）。视觉显隐全靠 variants 的 opacity/x。
              mt-5 让工具栏行与内容之间留出呼吸空隙（三视图共用）。 */}
          <div className="relative mt-5">
            {(Object.keys(TAB_META) as TasksView[]).map((key) => {
              const active = view === key;
              return (
                <motion.div
                  key={key}
                  custom={dir}
                  initial={false}
                  animate={active ? "active" : "inactive"}
                  variants={panelVariants}
                  role="tabpanel"
                  id={TAB_META[key].panelId}
                  aria-labelledby={TAB_META[key].testid}
                  aria-hidden={active ? undefined : true}
                  inert={!active}
                  data-testid={TAB_META[key].panelId}
                  className={cn(
                    // 非激活面板 absolute 贴顶、不贡献容器高度；激活面板保持
                    // 流式（block）撑起容器高度。min-w-0 保留：列表内 920px
                    // 表格需由内层 overflow-x-auto 滚动，不得撑出页面宽度。
                    "min-w-0",
                    !active && "pointer-events-none absolute inset-x-0 top-0",
                  )}
                >
                  {slots[key]}
                </motion.div>
              );
            })}
          </div>
        </div>
      </GanttControlsProvider>
    </ListFiltersProvider>
  );
}
