"use client";

/**
 * 日期选择复合组件：原生 `type="date"` input + shadcn Popover 日历。
 *
 * 设计意图（混合式）：
 * - input 保留原生键盘输入（可手打 YYYY-MM-DD），非日历选择时也走 onChange；
 * - Chromium 原生日历选择器用 `[&::-webkit-calendar-picker-indicator]:hidden`
 *   压掉，日历统一由 Popover 内的 Calendar 提供；
 * - 只用 PopoverAnchor 包 input，不用 PopoverTrigger：Radix 的 Trigger 会把
 *   input 渲染成 button 语义并抢焦点。**点击才弹日历**（聚焦不弹）。
 * - 受控打开：选择日历日后写回 `onChange(YYYY-MM-DD)` 并关闭。
 *
 * 日期零时区运算：Date ↔ 字符串只走本地 Y/M/D 拆装（`new Date(y, m-1, d)`
 * ↔ `getFullYear/getMonth/getDate`），不经 `Date.parse("YYYY-MM-DD")`
 * （后者按 UTC 解析，跨时区会串日）。
 *
 * 日历 locale 跟随 next-intl `useLocale()`：en → date-fns enUS，其余 → zhCN；
 * RDP 的上一月/下一月 aria label 走 `date.pickerPreviousMonth` /
 * `date.pickerNextMonth` 消息键。样式只走 token CSS 变量（继承 shadcn Input
 * 与 vendored Calendar 的默认映射）。
 *
 * 弹层碰撞边界：日历（w-72）比 date input 宽，在表单 Dialog 里若以视口做
 * 碰撞边界会溢出卡片（挂到卡外，见 2026-11-18 视觉反馈）。这里把 Radix
 * `collisionBoundary` 设为点击时取到的最近 `[role="dialog"]` 祖先（无对话
 * 框环境回落视口默认行为），加 `collisionPadding: 8`——放不下时由 Radix
 * 自动翻到输入框上方并平移回卡片内，与同弹窗 Select 的行为一致。
 */
import type { Day } from "date-fns";
import { enUS, zhCN } from "date-fns/locale";
import { CalendarPlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import type { DayPickerProps } from "react-day-picker";

import { attrPillTriggerClass } from "@/features/projects/components/AttrPill";
import { Calendar } from "@/components/ui/shadcn/calendar";
import { Input } from "@/components/ui/shadcn/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/shadcn/popover";
import { cn } from "@/lib/utils";

/** DatePicker 入参（受控值 + 原生 input 透传属性）。 */
export interface DatePickerProps {
  id?: string;
  /** 受控值：YYYY-MM-DD 或空串（未选）。 */
  value: string;
  /** 日历选日 / 用户在原生 input 手输时回调，参数为 YYYY-MM-DD 或空串。 */
  onChange: (value: string) => void;
  disabled?: boolean;
  /** → aria-invalid。 */
  invalid?: boolean;
  /** → aria-describedby。 */
  describedby?: string;
  /** → data-testid。 */
  testid?: string;
  /** → aria-label（无外部 label 时提供可访问名）。 */
  ariaLabel?: string;
  /** 透传到 input（保留现有宽度类）。 */
  className?: string;
}

/** 规范形态的 ISO 日期串（原生 date input 的取值格式）。 */
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 两位补零。 */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * "YYYY-MM-DD" → 本地零时 Date；空串 / 非法 / 不存在的日期返回 undefined。
 *
 * 先按正则拆出 Y/M/D 再本地构造；构造后回读三个分量必须与输入一致，
 * 借 Date 的月末回卷特性识别 2026-02-30 这类不存在的日期。
 */
export function parseISODate(value: string): Date | undefined {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return undefined;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return date;
}

/** 本地 Date → "YYYY-MM-DD"（月日两位补零）。 */
export function formatISODate(day: Date): string {
  return `${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`;
}

/**
 * 弹层碰撞边界：返回最近的 `[role="dialog"]` 祖先（含自身），无则 null
 * （Radix 回落视口边界）。挂载后经 anchor ref 取值，Portal 弹层只在
 * open 翻 true 后渲染，此时 ref 已就位。
 */
export function closestDialog(node: Element | null): Element | null {
  return node?.closest('[role="dialog"]') ?? null;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export type LocalizedCalendarProps = DistributiveOmit<
  DayPickerProps,
  "locale" | "weekStartsOn" | "labels"
>;

/**
 * 统一日历封装：locale 跟随 next-intl `useLocale()`，周起始固定周一，
 * 上下月 aria 文案走 `date.*` 消息键。业务代码只用本组件，不直接渲染裸
 * Calendar（date-guard 守卫）。
 */
export function LocalizedCalendar({
  formatters,
  ...props
}: LocalizedCalendarProps): ReactNode {
  const locale = useLocale();
  const t = useTranslations("date");
  const dateLocale = locale === "en" ? enUS : zhCN;
  const weekdayWidth = locale === "en" ? "abbreviated" : "narrow";

  return (
    <Calendar
      {...(props as DayPickerProps)}
      locale={dateLocale}
      weekStartsOn={1}
      labels={{
        labelPrevious: () => t("pickerPreviousMonth"),
        labelNext: () => t("pickerNextMonth"),
      }}
      formatters={{
        // WHY: 中文星期头用单字（一/二/三），英文用三字母缩写（Mon/Tue），
        // 避免 RDP 默认 cccccc 在英文下产出 Mo 这类过短缩写。
        formatWeekdayName: (weekday) =>
          dateLocale.localize.day(weekday.getDay() as Day, {
            width: weekdayWidth,
          }),
        ...formatters,
      }}
    />
  );
}

/**
 * 混合式日期选择器。input 点击弹出 Popover 日历；选择后写回并关闭。
 */
export function DatePicker({
  id,
  value,
  onChange,
  disabled,
  invalid,
  describedby,
  testid,
  ariaLabel,
  className,
}: DatePickerProps): ReactNode {
  const [open, setOpen] = useState(false);
  // 碰撞边界在点击时一次性取值（事件期读 DOM 合规；弹层开着时对话框不会动）。
  const [boundary, setBoundary] = useState<Element | null>(null);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          id={id}
          type="date"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onClick={(event) => {
            if (disabled) return;
            setBoundary(closestDialog(event.currentTarget));
            setOpen(true);
          }}
          disabled={disabled}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedby}
          aria-label={ariaLabel}
          data-testid={testid}
          className={cn(
            "[&::-webkit-calendar-picker-indicator]:hidden",
            className,
          )}
        />
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-2"
        collisionBoundary={boundary}
        collisionPadding={8}
      >
        <LocalizedCalendar
          mode="single"
          required
          selected={parseISODate(value)}
          defaultMonth={parseISODate(value)}
          onSelect={(day) => {
            if (!day) return;
            onChange(formatISODate(day));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** DatePill 入参：胶囊形态的日期字段（label + 内联原生 date input）。 */
export interface DatePillProps {
  id: string;
  /** → data-testid（e2e `.fill()` 契约打在原生 input 上）。 */
  testid?: string;
  /** 胶囊内标签；省略时仅图标 + 日期（外部行已有 label 的面板）。 */
  label?: string;
  /** 无可见标签时的可访问名。 */
  ariaLabel?: string;
  /** 受控值：YYYY-MM-DD 或空串。 */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** → 胶囊红边 + input aria-invalid。 */
  invalid?: boolean;
  /** 安静样式：无边框透明底（Linear 属性行口径）。 */
  quiet?: boolean;
}

/**
 * 胶囊形态日期字段：AttrPill 同款外壳（rounded-full / border / card 底），
 * 内嵌透明原生 date input。
 *
 * WHY: 保留原生 input 常驻可见而非收进 popover——e2e 依赖 testid `.fill()`
 * 直填（见 e2e/utils/flows.ts）；点 label 即经浏览器默认行为把点击转发给
 * input，触发同一套弹日历逻辑。
 */
export function DatePill({
  id,
  testid,
  label,
  ariaLabel,
  value,
  onChange,
  disabled,
  invalid,
  quiet = false,
}: DatePillProps): ReactNode {
  return (
    <label
      htmlFor={id}
      className={cn(
        // Label 元素 hosting 内嵌 Input：外壳与 AttrPill 同源（attrPillTriggerClass），
        // 禁用/错误态在此叠加；错误态 ring 对齐表单 aria-invalid 规格。
        attrPillTriggerClass(quiet),
        disabled && "cursor-not-allowed opacity-50",
        invalid &&
          "border-[var(--error)] ring-[3px] ring-[var(--error)]/25",
      )}
    >
      <CalendarPlusIcon className="size-3.5 text-[var(--color-text-muted)]" aria-hidden />
      {label ? <span>{label}</span> : null}
      <DatePicker
        id={id}
        testid={testid}
        ariaLabel={ariaLabel}
        value={value}
        onChange={onChange}
        disabled={disabled}
        invalid={invalid}
        className="h-auto w-[112px] border-none bg-transparent px-0 py-0 text-[13px] leading-none text-[var(--color-text-secondary)] shadow-none focus-visible:ring-0 dark:bg-transparent md:text-[13px]"
      />
    </label>
  );
}
