"use client";

import type { TaskStatus } from "@open-doing/types";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { formatTaskDate } from "@/lib/date-display";
import { PriorityDot } from "@/components/ui/PriorityChip";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { Button } from "@/components/ui/shadcn/button";
import { updatePersonalTaskAction } from "@/features/personal/tasks/actions";
import { TaskTags } from "@/features/tags/components/TaskTags";
import { canEditTask } from "@open-doing/core/features/tasks/permissions";
import { updateTeamTaskAction } from "@/features/tasks/actions";
import type { TeamRole } from "@open-doing/core/features/teams/permissions";
import { appendTaskOrigin } from "@/lib/task-origin";
import { getWeekStart } from "@open-doing/core/lib/today";

import { getOlderDoneTasksAction } from "../actions";
import type {
  KanbanCardItem,
  SpaceBoard,
  TeamKanbanCardItem,
  TeamSpaceBoard,
} from "@open-doing/core/features/kanban/service";
import { useIsDesktop } from "./useIsDesktop";

/** 列状态 -> e2e data-testid（与列文案无关）。 */
const KANBAN_COLUMN_TESTIDS: Record<TaskStatus, string> = {
  todo: "space-kanban-column-todo",
  in_progress: "space-kanban-column-in-progress",
  done: "space-kanban-column-done",
};

/** 空间看板入参（个人 / 团队共用，团队专有字段可选）。 */
export interface SpaceKanbanProps {
  variant: "personal" | "team";
  /** 已按 URL 筛选过滤后的看板数据。
   *
   * `doneTotal`/`doneOlderCount` 必须是 URL 筛选后的值（post-filter）；页面/RSC
   * 负责按筛选重算，组件不自行过滤。
   */
  board: SpaceBoard | TeamSpaceBoard;
  projects: { id: string; name: string; slug: string }[];
  /** 今天（Asia/Shanghai，`YYYY-MM-DD`）。 */
  today: string;
  // 团队专有
  teamId?: string;
  teamSlug?: string;
  role?: TeamRole;
  actorId?: string;
  /** taskId → 详情页 href（RSC 用 routes builder 生成，可能缺少部分卡片）。 */
  taskHrefs: Record<string, string>;
  /** 当前 URL 筛选（project slug / 仅未指派），原样带给展开「更早」的 Server Action。 */
  expandFilter?: { projectSlug?: string; unassignedOnly?: boolean };
  /**
   * 详情链接来源。传 `"tasks"` 时卡片链接带 `?from=tasks`（任务模块看板），
   * 传 `"project"` 时带 `?from=project`（项目详情任务 tab 看板），
   * 详情页据此把返回链接指回对应入口；RSC 按入口传，其它入口保持「返回项目」。
   */
  taskOrigin?: "tasks" | "project";
}

/** 看板列顺序（导出给列表视图的状态按钮组共用）。 */
export const STATUS_ORDER: readonly TaskStatus[] = ["todo", "in_progress", "done"];

/** 列头文案 key（`kanban` 命名空间），语言无关，渲染时翻译（列表视图共用）。 */
export const STATUS_KEYS: Record<TaskStatus, "colTodo" | "colInProgress" | "colDone"> = {
  todo: "colTodo",
  in_progress: "colInProgress",
  done: "colDone",
};

/**
 * 组件内部卡片模型：个人卡没有指派人字段，团队卡在基类上补充
 * `assigneeId` / `assigneeName`（可选，运行时由 variant 决定是否存在）。
 */
type BoardCard = KanbanCardItem & {
  assigneeId?: string | null;
  assigneeName?: string | null;
};

/** 组件内部看板状态：done 拆成近 7 天与「更早」展开部分。 */
interface LocalBoard {
  todo: BoardCard[];
  inProgress: BoardCard[];
  doneRecent: BoardCard[];
  /** 点击「查看更早」后才填充；收起时保留缓存以便再次展开。 */
  doneOlder: BoardCard[];
  doneOlderCount: number;
  doneTotal: number;
}

/** props.board → 本地状态（doneRecent 即 done 列的 7 天视图）。 */
function toLocalBoard(board: SpaceBoard | TeamSpaceBoard): LocalBoard {
  return {
    todo: board.todo,
    inProgress: board.inProgress,
    doneRecent: board.doneRecent,
    doneOlder: [],
    doneOlderCount: board.doneOlderCount,
    doneTotal: board.doneTotal,
  };
}

/** Server Action 失败时取第一条可展示文案（兜底文案由调用方按语言传入）。 */
export function firstError(errors: Record<string, string>, fallback: string): string {
  return errors.form ?? Object.values(errors)[0] ?? fallback;
}

/** 两个 `YYYY-MM-DD` 之间的整天数（UTC 毫秒算术，不依赖本地时区）。 */
function daysBetween(later: string, earlier: string): number {
  const toUtc = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };

  return Math.round((toUtc(later) - toUtc(earlier)) / 86_400_000);
}

/** ISO 时间戳 → Asia/Shanghai 日历日的 `YYYY-MM-DD`（完成日期口径）。 */
function completedCalendarDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/** 完成时间是否落在本周（含本周一零点，Asia/Shanghai）。 */
function completedThisWeek(completedAt: string, weekStart: string): boolean {
  return (
    new Date(completedAt).getTime() >=
    new Date(`${weekStart}T00:00:00+08:00`).getTime()
  );
}

/** 项目归属标识：语义色圆点（团队紫 / 个人薄荷）+ 文字，无底色——与彩色
 * 分类标签 chip（TagPill）拉开视觉层级（色点文字 = 归属，chip = 属性标记）。
 * 无项目的零散个人任务显示「个人」。导出给列表视图（SpaceTaskTable）的
 * 项目列复用同一口径。 */
export function ProjectTag({
  variant,
  projectName,
}: {
  variant: "personal" | "team";
  projectName: string;
}) {
  const t = useTranslations("kanban");
  const isTeam = variant === "team";
  const label = isTeam ? projectName : projectName || t("personalFallback");

  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-700)]">
      <span
        aria-hidden
        className={cn(
          "size-[7px] flex-none rounded-full",
          isTeam ? "bg-[var(--purple-600)]" : "bg-[var(--accent-mint)]",
        )}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

/**
 * 卡片底部截止文案（全站绝对日期口径）：
 * 逾期红「YYYY-MM-DD · 已逾期 N 天」/ 临期琥珀色「YYYY-MM-DD」/
 * 未来灰「YYYY-MM-DD」/ 无「—」；done 卡显示完成日期「YYYY-MM-DD 完成」。
 */
/** 导出给列表视图（SpaceTaskTable）的截止列复用同一口径。
 *
 * `compact` 渲染纯日期（宽度有界，列表窄列防溢出），完整文案进 `title`；
 * 缺省 false，看板卡与任务模块维持全文。
 */
export function DueLabel({
  card,
  today,
  compact = false,
}: {
  card: BoardCard;
  today: string;
  compact?: boolean;
}) {
  const t = useTranslations("kanban");
  if (card.status === "done") {
    if (!card.completedAt) {
      return <span className="text-[13px] text-[var(--ink-400)]">—</span>;
    }
    const full = t("completedOn", {
      date: completedCalendarDate(card.completedAt),
    });
    return (
      <span
        className="whitespace-nowrap text-[13px] text-[var(--ink-400)]"
        title={compact ? full : card.completedAt}
      >
        {compact ? completedCalendarDate(card.completedAt) : full}
      </span>
    );
  }

  if (!card.dueDate) {
    return <span className="text-[13px] text-[var(--ink-400)]">—</span>;
  }

  if (card.dueDate < today) {
    const full = t("overdueShort", {
      date: formatTaskDate(card.dueDate),
      days: daysBetween(today, card.dueDate),
    });
    return (
      <span
        className="whitespace-nowrap text-[13px] font-semibold text-[var(--status-overdue)]"
        title={compact ? full : card.dueDate}
      >
        {compact ? formatTaskDate(card.dueDate) : full}
      </span>
    );
  }

  if (card.dueDate === today || daysBetween(today, card.dueDate) === 1) {
    return (
      <span
        className="whitespace-nowrap text-[13px] font-semibold text-[var(--warning-600)]"
        title={card.dueDate}
      >
        {formatTaskDate(card.dueDate)}
      </span>
    );
  }

  return (
    <span
      className="whitespace-nowrap text-[13px] text-[var(--ink-500)]"
      title={card.dueDate}
    >
      {formatTaskDate(card.dueDate)}
    </span>
  );
}

/** 卡片移动端（<861px）的状态切换按钮：无编辑权时整组禁用。 */
function SpaceStatusButtons({
  variant,
  card,
  teamId,
  editable,
  onChanged,
}: {
  variant: "personal" | "team";
  card: BoardCard;
  teamId?: string;
  editable: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("kanban");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [pending, setPending] = useState<TaskStatus | null>(null);

  async function change(status: TaskStatus) {
    if (pending || status === card.status) return;

    setPending(status);
    try {
      const result =
        variant === "personal"
          ? await updatePersonalTaskAction(card.id, { status })
          : teamId
            ? await updateTeamTaskAction(card.id, { teamId, status })
            : null;

      if (!result) return;

      if (!result.ok) {
        toast.error(firstError(result.errors, tErrors("operationFailed")));
        return;
      }

      onChanged();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {STATUS_ORDER.map((status) => {
        const current = status === card.status;
        const loading = pending === status;

        return (
          <Button
            key={status}
            data-testid={`task-status-button-${status}`}
            size="sm"
            variant={current ? "default" : "outline"}
            disabled={!editable || current || pending !== null}
            onClick={() => {
              void change(status);
            }}
          >
            {loading ? (
              <Loader2Icon aria-hidden className="size-3.5 animate-spin" />
            ) : null}
            {t(STATUS_KEYS[status])}
          </Button>
        );
      })}
    </div>
  );
}

/** 卡片外壳样式（真实卡片与 DragOverlay 克隆共用）。 */
const KANBAN_CARD_SHELL =
  "rounded-xl border border-[var(--border-default)] bg-white px-3.5 py-3";

/**
 * 卡片内容面：真实卡片的把手内层与 DragOverlay 克隆共用（克隆经
 * DragOverlay 的 pointer-events: none 不可交互）。
 */
function SpaceKanbanCardFace({
  variant,
  card,
  today,
  href,
}: {
  variant: "personal" | "team";
  card: BoardCard;
  today: string;
  href?: string;
}) {
  const t = useTranslations("kanban");
  const tTasks = useTranslations("tasks");
  const done = card.status === "done";
  const titleClassName = `block truncate text-[13px] font-semibold leading-[1.35] ${
    done ? "text-[var(--ink-700)]" : "text-[var(--ink-900)]"
  }`;

  return (
    <>
      {/* 首行恒定结构：项目归属（色点+文字）+ 分类标签（≤2，超出 +N）+
          子任务计数——行数与标签数量解耦，卡片严格 3 行等高。行高锁定
          h-5（= 标签 chip 高度）：无 chip 的行内容垂直居中，首行高度不随
          内容浮动，列内/列间卡片底边对齐。 */}
      <div className="mb-2 flex h-5 min-w-0 items-center gap-1.5">
        <ProjectTag variant={variant} projectName={card.projectName} />
        {card.tags && card.tags.length > 0 ? (
          <TaskTags tags={card.tags} max={2} nowrap />
        ) : null}
        <span className="flex-1" />
        {card.subtaskTotal > 0 ? (
          <span className="flex-none text-[11px] tabular-nums text-[var(--ink-400)]">
            {t("subtasksCount", {
              done: card.subtaskDone,
              total: card.subtaskTotal,
            })}
          </span>
        ) : null}
      </div>

      {href ? (
        <Link
          href={href}
          draggable={false}
          className={`block hover:underline ${titleClassName}`}
        >
          {card.title}
        </Link>
      ) : (
        <span className={`block ${titleClassName}`}>{card.title}</span>
      )}

      <div
        className={`mt-2.5 flex items-center gap-2 ${
          variant === "team" ? "" : "justify-between"
        }`}
      >
        <PriorityDot priority={card.priority} />
        {variant === "team" ? (
          card.assigneeName ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--ink-500)]">
              {/* Avatar color is keyed by user id; "" is a deterministic sentinel never seeded from the name. */}
              <UserAvatar
                userId={card.assigneeId ?? ""}
                name={card.assigneeName}
                size={22}
              />
              <span className="truncate">{card.assigneeName}</span>
            </span>
          ) : (
            <span className="inline-flex h-[22px] flex-none items-center rounded-full bg-[var(--surface-inset)] px-2 text-[11px] font-medium text-[var(--ink-500)]">
              {tTasks("unassigned")}
            </span>
          )
        ) : null}

        <span className={variant === "team" ? "ml-auto" : undefined}>
          <DueLabel card={card} today={today} />
        </span>
      </div>
    </>
  );
}

/** 单张任务卡片。 */
function SpaceKanbanCard({
  variant,
  card,
  today,
  href,
  draggable,
  editable,
  teamId,
  onChanged,
}: {
  variant: "personal" | "team";
  card: BoardCard;
  today: string;
  href?: string;
  draggable: boolean;
  editable: boolean;
  teamId?: string;
  onChanged: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    disabled: !draggable,
  });

  // 原卡不随指针平移，拖拽视觉由 DragOverlay 克隆承担：平移的原卡会飞出
  // 列容器、以半透明压在吸顶列头上，看起来像列头透字。
  return (
    <div
      ref={setNodeRef}
      className={`${KANBAN_CARD_SHELL} shadow-[var(--shadow-rest)] transition-[box-shadow] duration-200 ease-out hover:shadow-[var(--shadow-card-hover)] ${
        isDragging ? "opacity-50" : card.status === "done" ? "opacity-75" : ""
      }`}
    >
      {/* 拖拽把手覆盖卡片主体；窄屏不挂监听，保住 touch 滚动。 */}
      <div
        {...(draggable ? attributes : {})}
        {...listeners}
        aria-label={card.title}
        className={`select-none min-[861px]:cursor-grab min-[861px]:touch-none ${
          draggable ? "" : "cursor-auto"
        }`}
      >
        <SpaceKanbanCardFace
          variant={variant}
          card={card}
          today={today}
          href={href}
        />
      </div>

      <div className="mt-2.5 min-[861px]:hidden">
        <SpaceStatusButtons
          variant={variant}
          card={card}
          teamId={teamId}
          editable={editable}
          onChanged={onChanged}
        />
      </div>
    </div>
  );
}

/** 看板单列（同时是拖放目标）。 */
function SpaceKanbanColumn({
  variant,
  status,
  cards,
  today,
  count,
  overdueCount,
  weekDoneCount,
  doneOlderCount,
  expanded,
  loadingOlder,
  onToggleOlder,
  taskHrefs,
  teamId,
  isDesktop,
  canEditCard,
  onChanged,
  dragging,
}: {
  variant: "personal" | "team";
  status: TaskStatus;
  cards: BoardCard[];
  today: string;
  count: number;
  overdueCount: number;
  weekDoneCount: number;
  doneOlderCount: number;
  expanded: boolean;
  loadingOlder: boolean;
  onToggleOlder: () => void;
  taskHrefs: Record<string, string>;
  teamId?: string;
  isDesktop: boolean;
  canEditCard: (card: BoardCard) => boolean;
  onChanged: () => void;
  /** 当前被拖卡片及其实测高度（落位槽等高用）；未拖拽时为 null。 */
  dragging: { card: BoardCard; height: number } | null;
}) {
  const t = useTranslations("kanban");
  const { setNodeRef, isOver } = useDroppable({ id: status });

  // Linear/Jira 式落位槽：目标列的卡片列表让出空位指示真实落点（活跃列垫底 /
  // done 置顶），槽体恒在列头下方——滚动吸顶时其顶边被不透明列头遮蔽，列头
  // 上方零高亮。列容器不再参与任何拖放染色（参照 Linear/Jira 的稳定 chrome）。
  const showSlot = isOver && dragging !== null && dragging.card.status !== status;
  const slotNode = showSlot ? (
    <div
      aria-hidden
      data-testid="kanban-drop-slot"
      className="rounded-xl border-[1.5px] border-dashed border-[var(--purple-600)] bg-[var(--surface-cool)]"
      style={{ height: Math.max(dragging.height, 72) }}
    />
  ) : null;

  return (
    <section
      ref={setNodeRef}
      data-testid={KANBAN_COLUMN_TESTIDS[status]}
      aria-label={t(STATUS_KEYS[status])}
      className="min-w-0 rounded-2xl bg-[var(--surface-subtle)] p-3"
    >
      <header
        className={cn(
          "sticky top-0 z-10 -mx-3 flex items-center gap-2 bg-[var(--surface-subtle)] px-5 pb-3 pt-2",
        )}
      >
        <span className="text-[13px] font-bold text-[var(--ink-900)]">
          {t(STATUS_KEYS[status])}
        </span>
        <span className="rounded-full bg-[var(--surface-inset)] px-2 py-0.5 text-[11px] font-bold text-[var(--ink-500)]">
          {count}
        </span>
        {overdueCount > 0 ? (
          <span
            className="rounded-full px-2 py-0.5 text-[11px] font-bold"
            style={{ color: "var(--status-overdue)", background: "var(--status-overdue-bg)" }}
          >
            {t("overdueBadge", { count: overdueCount })}
          </span>
        ) : null}
        {status === "done" ? (
          <span
            className="rounded-full px-2 py-0.5 text-[11px] font-bold"
            style={{
              color: "var(--purple-600)",
              background: "var(--accent-lavender-bg)",
            }}
          >
            {t("weekDoneBadge", { count: weekDoneCount })}
          </span>
        ) : null}
        {status === "todo" ? (
          <span className="ml-auto text-[11px] text-[var(--ink-400)]">
            {t("sortedByDueDate")}
          </span>
        ) : null}
      </header>

      <div className="flex flex-col gap-2">
        {/* 有卡片时按列类型把唯一落点槽放在 done 顶部 / 活跃列底部；
            空列时槽体直接占据主体位置，避免空状态分支与列尾分支重复渲染。 */}
        {status === "done" && cards.length > 0 ? slotNode : null}
        {cards.length === 0 ? (
          slotNode ?? (
            <p className="rounded-lg border border-dashed border-[var(--border-default)] px-3 py-4 text-center text-[13px] text-[var(--ink-400)]">
              {t("emptyColumn")}
            </p>
          )
        ) : (
          cards.map((card) => {
            const editable = canEditCard(card);

            return (
              <SpaceKanbanCard
                key={card.id}
                variant={variant}
                card={card}
                today={today}
                href={taskHrefs[card.id]}
                draggable={isDesktop && editable}
                editable={editable}
                teamId={teamId}
                onChanged={onChanged}
              />
            );
          })
        )}
        {status !== "done" && cards.length > 0 ? slotNode : null}

        {status === "done" && (doneOlderCount > 0 || expanded) ? (
          <button
            type="button"
            disabled={loadingOlder}
            onClick={onToggleOlder}
            className="mt-2 block w-full border-t border-dashed border-[var(--border-default)] px-2 pb-0.5 pt-[9px] text-left"
          >
            <span className="text-[12px] font-medium text-[var(--purple-600)]">
              {expanded
                ? t("collapseAll", { count })
                : t("expandOlder", { count: doneOlderCount })}
            </span>
            <span className="mt-0.5 block text-[11px] text-[var(--ink-400)]">
              {expanded ? t("collapseHint") : t("expandHint")}
            </span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** 在本地看板中按 id 查找卡片（含已展开的更早 done 卡）。 */
function findCard(board: LocalBoard, cardId: string): BoardCard | undefined {
  return (
    board.todo.find((card) => card.id === cardId) ??
    board.inProgress.find((card) => card.id === cardId) ??
    board.doneRecent.find((card) => card.id === cardId) ??
    board.doneOlder.find((card) => card.id === cardId)
  );
}

/** 从全部列中移除卡片并放入目标列（done 置顶，活跃列垫底）。 */
function moveCard(
  board: LocalBoard,
  cardId: string,
  status: TaskStatus,
): LocalBoard {
  const card = findCard(board, cardId);
  if (!card) return board;

  const strip = (cards: BoardCard[]) =>
    cards.filter((item) => item.id !== cardId);

  const next: LocalBoard = {
    ...board,
    todo: strip(board.todo),
    inProgress: strip(board.inProgress),
    doneRecent: strip(board.doneRecent),
    doneOlder: strip(board.doneOlder),
  };

  const moved: BoardCard = {
    ...card,
    status,
    completedAt:
      status === "done"
        ? (card.completedAt ?? new Date().toISOString())
        : null,
  };

  if (status === "todo") {
    next.todo = [...next.todo, moved];
  } else if (status === "in_progress") {
    next.inProgress = [...next.inProgress, moved];
  } else {
    next.doneRecent = [moved, ...next.doneRecent];
  }

  // 卡片只会移入 todo / in_progress / doneRecent，不会移入 doneOlder（目标列
  // 只有上面三个）。从展开的更早区拖出卡片时同步递减 doneOlderCount，否则
  // done 列头计数与「已显示全部 N 项」在 refresh 落地前会偏大 1。
  if (board.doneOlder.some((item) => item.id === cardId)) {
    next.doneOlderCount = board.doneOlderCount - 1;
  }

  return next;
}

/**
 * 空间级 Kanban（个人 / 团队共用，对照 `space-kanban-*.html`）。
 *
 * - 三列「待办 / 进行中 / 已完成」，跨项目聚合；
 * - ≥861px 可拖拽（团队卡需 `canEditTask`），拖卡落列即乐观更新状态，
 *   失败回滚并 `message.error`；拖拽只改状态、不改项目；
 * - <861px 单列堆叠，卡内状态按钮完成流转；
 * - done 列默认只显示近 7 天，尾部「查看更早」原地展开全部已完成任务。
 */
export function SpaceKanban({
  variant,
  board,
  today,
  teamId,
  teamSlug,
  role,
  actorId,
  taskHrefs,
  expandFilter,
  taskOrigin,
}: SpaceKanbanProps) {
  const router = useRouter();
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const tKanban = useTranslations("kanban");
  const isDesktop = useIsDesktop();

  // 来源入口：卡片链接统一带来源参数（任务模块 → 「← 返回任务」；
  // 项目任务 tab → 「← 返回项目」回到 tab=tasks 看板）。
  const cardHrefs =
    taskOrigin === "tasks" || taskOrigin === "project"
      ? Object.fromEntries(
          Object.entries(taskHrefs).map(([id, href]) => [
            id,
            appendTaskOrigin(
              href,
              taskOrigin === "project" ? { fromProject: true } : {},
            ),
          ]),
        )
      : taskHrefs;

  const [local, setLocal] = useState<LocalBoard>(() => toLocalBoard(board));
  const [syncedBoard, setSyncedBoard] = useState(board);
  // 展开状态不进 URL；任何触发 router.refresh() 的成功操作（如拖拽）会经
  // 渲染期同步重置展开视图，属预期行为。
  const [expanded, setExpanded] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // 服务端刷新（router.refresh）后以最新 props 为准；展开状态一并回到 7 天视图。
  // 渲染期同步 props → state 是 React 推荐的写法，避免 effect 多跑一轮渲染。
  if (board !== syncedBoard) {
    setSyncedBoard(board);
    setLocal(toLocalBoard(board));
    setExpanded(false);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  // 拖拽中的卡（DragOverlay 克隆数据源 + 落位槽等高来源）；结束/取消即清空。
  // 高度取拖拽开始时原卡实测值（槽体与被拖卡等高）。
  const [draggingCard, setDraggingCard] = useState<{
    card: BoardCard;
    height: number;
  } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  // WHY: 克隆位移钳在看板网格矩形内——拖出看板（列头上方的页头区）的卡片
  // 视觉上等同「内容出现在列头之上」，违背列头隔绝卡片内容的验收口径；
  // 不引入 @dnd-kit/modifiers 依赖，位移数学与 restrictToParentElement 一致
  // （当前矩形 = draggingNodeRect + transform，钳回 boardRef 矩形内）。
  const restrictToBoardRect = useCallback<Modifier>(({ draggingNodeRect, transform }) => {
    const boardRect = boardRef.current?.getBoundingClientRect();
    if (!boardRect || !draggingNodeRect) return transform;

    const minX = boardRect.left - draggingNodeRect.left;
    const maxX = boardRect.right - draggingNodeRect.right;
    const minY = boardRect.top - draggingNodeRect.top;
    const maxY = boardRect.bottom - draggingNodeRect.bottom;

    return {
      ...transform,
      x: Math.min(Math.max(transform.x, minX), Math.max(minX, maxX)),
      y: Math.min(Math.max(transform.y, minY), Math.max(minY, maxY)),
    };
  }, []);

  const weekStart = getWeekStart(today);

  /** 编辑权只看角色 / 责任人，与视口无关；个人空间恒可编辑。 */
  function canEditCard(card: BoardCard): boolean {
    if (variant === "personal") return true;

    return canEditTask({
      role: role ?? null,
      actorId: actorId ?? "",
      assigneeId: card.assigneeId ?? null,
    });
  }

  function applyStatus(cardId: string, status: TaskStatus) {
    setLocal((current) => moveCard(current, cardId, status));
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;

    const cardId = String(active.id);
    const nextStatus = String(over.id) as TaskStatus;
    if (!STATUS_ORDER.includes(nextStatus)) return;

    const card = findCard(local, cardId);
    if (!card || card.status === nextStatus) return;

    // 防御性再判一次：member 拖他人 / 未指派卡静默返回。
    if (!canEditCard(card)) return;

    // 失败回滚用功能式更新把卡移回原列（originalStatus 在乐观移动前捕获）：
    // 乐观移动与回滚之间落地的其他状态变更不会被旧快照覆盖。
    const originalStatus = card.status;
    applyStatus(cardId, nextStatus);

    try {
      let errors: Record<string, string> | null = null;

      if (variant === "personal") {
        const result = await updatePersonalTaskAction(cardId, {
          status: nextStatus,
        });
        if (!result.ok) errors = result.errors;
      } else if (teamId) {
        const result = await updateTeamTaskAction(cardId, {
          teamId,
          status: nextStatus,
        });
        if (!result.ok) errors = result.errors;
      } else {
        setLocal((current) => moveCard(current, cardId, originalStatus));
        return;
      }

      if (errors) {
        setLocal((current) => moveCard(current, cardId, originalStatus));
        toast.error(firstError(errors, tErrors("operationFailed")));
        return;
      }

      router.refresh();
    } catch {
      setLocal((current) => moveCard(current, cardId, originalStatus));
      toast.error(tCommon("networkError"));
    }
  }

  async function toggleOlderDone() {
    if (expanded) {
      setExpanded(false);
      return;
    }

    if (local.doneOlderCount === 0) return;

    // 已缓存过更早列表时直接复用，无需再次请求。
    if (local.doneOlder.length > 0) {
      setExpanded(true);
      return;
    }

    setLoadingOlder(true);
    try {
      // 展开取数必须沿用当前 URL 筛选，否则「更早」列表会把过滤外的卡混进来。
      const result = await getOlderDoneTasksAction(
        variant === "team"
          ? {
              spaceType: "team",
              teamSlug: teamSlug ?? "",
              ...(expandFilter ?? {}),
            }
          : {
              spaceType: "personal",
              ...(expandFilter?.projectSlug
                ? { projectSlug: expandFilter.projectSlug }
                : {}),
            },
      );

      if (!result.ok) {
        toast.error(tKanban("loadFailed"));
        return;
      }

      // 团队分支的运行期载荷是 TeamKanbanCardItem[]：producer 为
      // getOlderDoneTeamTasks()，且 Server Action 序列化保留全部自有属性；
      // 冻结签名是 KanbanCardItem[]，故此处按运行期保证收窄。
      const older =
        variant === "team"
          ? (result.data as TeamKanbanCardItem[])
          : result.data;

      setLocal((current) => ({ ...current, doneOlder: older }));
      setExpanded(true);
    } catch {
      toast.error(tKanban("loadFailed"));
    } finally {
      setLoadingOlder(false);
    }
  }

  const doneCards = expanded
    ? [...local.doneRecent, ...local.doneOlder]
    : local.doneRecent;

  const weekDoneCount = local.doneRecent.filter(
    (card) =>
      card.completedAt !== null &&
      completedThisWeek(card.completedAt, weekStart),
  ).length;

  const columns: Record<
    TaskStatus,
    { cards: BoardCard[]; count: number; overdueCount: number }
  > = {
    todo: {
      cards: local.todo,
      count: local.todo.length,
      overdueCount: local.todo.filter(
        (card) => card.dueDate !== null && card.dueDate < today,
      ).length,
    },
    in_progress: {
      cards: local.inProgress,
      count: local.inProgress.length,
      overdueCount: local.inProgress.filter(
        (card) => card.dueDate !== null && card.dueDate < today,
      ).length,
    },
    done: {
      cards: doneCards,
      // done 列头显示全部已完成数（原型口径：近 7 天 + 更早），不是可见卡片数。
      // 用 recent.length + doneOlderCount 而非 board.doneTotal：乐观移动会重排
      // recent / older，且移出 older 时 moveCard 会同步递减 doneOlderCount，
      // 各桶派生计数随乐观更新自愈，免等 refresh。
      count: local.doneRecent.length + local.doneOlderCount,
      overdueCount: 0,
    },
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      modifiers={[restrictToBoardRect]}
      onDragStart={(event: DragStartEvent) => {
        const card = findCard(local, String(event.active.id));
        setDraggingCard(
          card
            ? { card, height: event.active.rect.current.initial?.height ?? 0 }
            : null,
        );
      }}
      onDragEnd={(event) => {
        setDraggingCard(null);
        void handleDragEnd(event);
      }}
      onDragCancel={() => {
        setDraggingCard(null);
      }}
    >
      <div
        ref={boardRef}
        className="grid min-w-0 grid-cols-1 items-start gap-4 min-[861px]:grid-cols-3"
      >
        {STATUS_ORDER.map((status) => {
          const column = columns[status];

          return (
            <SpaceKanbanColumn
              key={status}
              variant={variant}
              status={status}
              cards={column.cards}
              today={today}
              count={column.count}
              overdueCount={column.overdueCount}
              weekDoneCount={weekDoneCount}
              doneOlderCount={local.doneOlderCount}
              expanded={expanded}
              loadingOlder={loadingOlder}
              onToggleOlder={() => {
                void toggleOlderDone();
              }}
              taskHrefs={cardHrefs}
              teamId={teamId}
              isDesktop={isDesktop}
              canEditCard={canEditCard}
              onChanged={() => router.refresh()}
              dragging={draggingCard}
            />
          );
        })}
      </div>

      {/* 跟手克隆浮层：不设 z（列头/顶栏 z-10/z-20 恒在其上），配合
          restrictToBoard 克隆永不离开看板区域——列头必须隔绝一切卡片内容。 */}
      <DragOverlay>
        {draggingCard ? (
          <div
            className={`${KANBAN_CARD_SHELL} shadow-[var(--shadow-card-hover)] ${
              draggingCard.card.status === "done" ? "opacity-75" : ""
            }`}
          >
            <SpaceKanbanCardFace
              variant={variant}
              card={draggingCard.card}
              today={today}
              href={cardHrefs[draggingCard.card.id]}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
