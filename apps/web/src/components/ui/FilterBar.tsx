"use client";

import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  ListFilterIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { Input } from "@/components/ui/shadcn/input";
import { cn } from "@/lib/utils";

export interface FilterOption {
  value: string;
  label: string;
  /** Optional semantic icon rendered before the option label. */
  icon?: ReactNode;
  /** Optional facet count shown as muted trailing metadata. */
  count?: number;
}

export interface FilterField {
  id: string;
  label: string;
  /** Optional field icon shown in the field list and applied token. */
  icon?: ReactNode;
  options: FilterOption[];
  /** Render value choices as single-select semantics while keeping the shared panel. */
  singleSelect?: boolean;
  /** Optional reset row label (for legacy filters whose empty value is "all"). */
  allLabel?: string;
}

export type FilterValues = Record<string, string[]>;

export interface FilterBarLabels {
  filter: string;
  clearAll: string;
  removeField: (label: string) => string;
  /** When both option-search labels are supplied, long value lists get a filter input. */
  optionSearchPlaceholder?: string;
  noOptions?: string;
}

const triggerClass =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-btn)] border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text)]";

/**
 * Linear-style filter controls: one Add-filter entry plus compact field chips.
 * Values within a field use OR semantics; separate fields are combined by the
 * caller with AND. Checkbox selection keeps the popover open for quick edits.
 */
export function FilterBar({
  fields,
  values,
  onChange,
  labels,
  testIdPrefix,
  triggerTestId,
  testIdLayout = "grouped",
  align = "left",
  search,
  sort,
  className,
}: {
  fields: FilterField[];
  values: FilterValues;
  onChange: (fieldId: string, next: string[]) => void;
  labels: FilterBarLabels;
  testIdPrefix: string;
  /** Override the closed-state entry testid. */
  triggerTestId?: string;
  /** grouped = FilterBar native ids; flat preserves legacy `<prefix>-<field>-option-*` ids. */
  testIdLayout?: "grouped" | "flat";
  /** Toolbar placement. Right-aligned toolbars use an in-panel field/options rail. */
  align?: "left" | "right";
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    ariaLabel?: string;
    testId?: string;
  };
  sort?: ReactNode;
  className?: string;
}) {
  const activeFields = fields.filter((field) => (values[field.id]?.length ?? 0) > 0);
  const activeCount = activeFields.reduce(
    (count, field) => count + (values[field.id]?.length ?? 0),
    0,
  );
  const fieldTestId = (fieldId: string) =>
    testIdLayout === "flat"
      ? `${testIdPrefix}-${fieldId}`
      : `${testIdPrefix}-field-${fieldId}`;
  const optionTestId = (fieldId: string, value: string) =>
    testIdLayout === "flat"
      ? `${testIdPrefix}-${fieldId}-option-${value}`
      : `${testIdPrefix}-option-${fieldId}-${value}`;
  const rightAligned = align === "right";
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const activeField =
    fields.find((field) => field.id === activeFieldId) ?? fields[0] ?? null;

  function focusFirstOption(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "ArrowRight") return;
    const content = event.currentTarget.closest<HTMLElement>(
      "[data-slot='dropdown-menu-content']",
    );
    const option = content?.querySelector<HTMLElement>(
      '[role="menuitemcheckbox"], [role="menuitemradio"]',
    );
    option?.focus();
    event.preventDefault();
  }

  function focusActiveField(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" || event.target instanceof HTMLInputElement) return;
    const content = event.currentTarget.closest<HTMLElement>(
      "[data-slot='dropdown-menu-content']",
    );
    const field = activeField
      ? content?.querySelector<HTMLElement>(
          `[data-testid="${fieldTestId(activeField.id)}"]`,
        )
      : null;
    field?.focus();
    event.preventDefault();
  }

  return (
    <div
      data-align={rightAligned ? "right" : "left"}
      className={cn(
        "flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-2",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-wrap items-center gap-2",
          rightAligned && "justify-end",
        )}
      >
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid={triggerTestId ?? `${testIdPrefix}-filter`}
              aria-label={labels.filter}
              className={cn(
                triggerClass,
                activeCount > 0
                  ? "bg-[var(--color-surface-selected)] text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text)]"
                  : "",
              )}
            >
              <ListFilterIcon className="size-3.5" aria-hidden="true" />
              <span>{labels.filter}</span>
              {activeCount > 0 ? (
                <span className="min-w-4 rounded-full bg-[var(--color-primary-bg)] px-1 text-center text-[10px] font-semibold leading-4 text-[var(--color-primary)]">
                  {activeCount}
                </span>
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={rightAligned ? "end" : "start"}
            aria-label={labels.filter}
            className={
              rightAligned
                ? "w-[min(27rem,calc(100vw-2rem))] overflow-hidden p-0"
                : "w-60 p-1.5"
            }
          >
            {rightAligned && activeField ? (
              <div
                className="flex max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))]"
                onKeyDown={focusActiveField}
              >
                <div
                  role="group"
                  aria-label={labels.filter}
                  className="w-36 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] p-1.5 sm:w-44"
                >
                  {fields.map((field) => {
                    const selected = values[field.id] ?? [];
                    const active = field.id === activeField.id;
                    return (
                      <DropdownMenuItem
                        key={field.id}
                        data-testid={fieldTestId(field.id)}
                        aria-controls={`${testIdPrefix}-panel-${field.id}`}
                        aria-expanded={active}
                        aria-current={active ? "true" : undefined}
                        onSelect={(event) => {
                          event.preventDefault();
                          setActiveFieldId(field.id);
                        }}
                        onPointerEnter={() => setActiveFieldId(field.id)}
                        onFocus={() => setActiveFieldId(field.id)}
                        onKeyDown={focusFirstOption}
                        className={cn(
                          "min-h-9 gap-2 rounded-[var(--radius-8)] px-2",
                          active
                            ? "bg-[var(--color-surface-hover)] text-[var(--color-text)]"
                            : "",
                        )}
                      >
                        {field.icon ? (
                          <span
                            className="flex size-4 shrink-0 items-center justify-center text-[var(--color-text-muted)] [&_svg]:size-4"
                            aria-hidden="true"
                          >
                            {field.icon}
                          </span>
                        ) : null}
                        <span className="flex-1 truncate">{field.label}</span>
                        {selected.length > 0 ? (
                          <span className="rounded-full bg-[var(--color-primary-bg)] px-1.5 text-[11px] font-medium leading-[18px] tabular-nums text-[var(--color-primary)]">
                            {selected.length}
                          </span>
                        ) : null}
                      </DropdownMenuItem>
                    );
                  })}
                </div>
                <div
                  id={`${testIdPrefix}-panel-${activeField.id}`}
                  role="group"
                  aria-label={activeField.label}
                  className="min-w-0 flex-1 overflow-y-auto p-1.5"
                >
                  <FilterOptions
                    field={activeField}
                    selected={values[activeField.id] ?? []}
                    onChange={onChange}
                    labels={labels}
                    optionTestId={optionTestId}
                  />
                </div>
              </div>
            ) : (
              fields.map((field) => {
                const selected = values[field.id] ?? [];
                return (
                  <DropdownMenuSub key={field.id}>
                    <DropdownMenuSubTrigger
                      data-testid={fieldTestId(field.id)}
                      className="min-h-9 gap-2 rounded-[var(--radius-8)] px-2"
                    >
                      {field.icon ? (
                        <span
                          className="flex size-4 shrink-0 items-center justify-center text-[var(--color-text-muted)] [&_svg]:size-4"
                          aria-hidden="true"
                        >
                          {field.icon}
                        </span>
                      ) : null}
                      <span className="flex-1 truncate">{field.label}</span>
                      {selected.length > 0 ? (
                        <span className="rounded-full bg-[var(--color-primary-bg)] px-1.5 text-[11px] font-medium leading-[18px] tabular-nums text-[var(--color-primary)]">
                          {selected.length}
                        </span>
                      ) : null}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] min-w-60 p-1.5">
                      <FilterOptions
                        field={field}
                        selected={selected}
                        onChange={onChange}
                        labels={labels}
                        optionTestId={optionTestId}
                      />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              })
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {activeFields.map((field) => (
          <ActiveFilterChip
            key={field.id}
            field={field}
            selected={values[field.id] ?? []}
            onChange={onChange}
            labels={labels}
            testIdPrefix={testIdPrefix}
            optionTestId={optionTestId}
          />
        ))}

        {activeCount > 0 ? (
          <button
            type="button"
            data-testid={`${testIdPrefix}-clear`}
            onClick={() => {
              for (const field of activeFields) onChange(field.id, []);
            }}
            className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-[var(--radius-btn)] px-2 text-[12px] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)]"
          >
            {labels.clearAll}
          </button>
        ) : null}
      </div>

      {search || sort ? (
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-nowrap lg:ml-auto">
          {search ? (
            <label className="relative block min-w-0 flex-1 md:flex-none">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--color-text-faint)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
                placeholder={search.placeholder}
                aria-label={search.ariaLabel ?? search.placeholder}
                data-testid={search.testId}
                className="h-8 w-full min-w-0 rounded-[var(--radius-btn)] border-[var(--border-subtle)] bg-transparent pl-8 text-[13px] shadow-none hover:border-[var(--border-default)] hover:bg-[var(--color-surface-hover)] focus-visible:border-transparent focus-visible:bg-[var(--color-surface)] md:w-52 md:flex-none"
              />
            </label>
          ) : null}
          {sort}
        </div>
      ) : null}
    </div>
  );
}

function ActiveFilterChip({
  field,
  selected,
  onChange,
  labels,
  testIdPrefix,
  optionTestId,
}: {
  field: FilterField;
  selected: string[];
  onChange: (fieldId: string, next: string[]) => void;
  labels: FilterBarLabels;
  testIdPrefix: string;
  optionTestId: (fieldId: string, value: string) => string;
}) {
  const selectedOptions = field.options.filter((option) => selected.includes(option.value));
  const firstLabel = selectedOptions[0]?.label ?? selected[0];
  const leadingIcon = selectedOptions[0]?.icon ?? field.icon;
  const remaining = selected.length - 1;

  return (
    <div
      data-testid={`${testIdPrefix}-chip-${field.id}`}
      className="inline-flex h-8 max-w-[min(17rem,72vw)] shrink-0 items-center whitespace-nowrap rounded-[var(--radius-btn)] border border-[var(--border-subtle)] bg-[var(--color-surface)] text-[12px] text-[var(--color-text-secondary)] transition-colors hover:border-[var(--border-default)]"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid={`${testIdPrefix}-chip-trigger-${field.id}`}
            className="flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-l-[var(--radius-btn)] py-1 pr-1 pl-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]"
          >
            {leadingIcon ? (
              <span
                className="flex size-4 shrink-0 items-center justify-center text-[var(--color-text-muted)] [&_svg]:size-3.5"
                aria-hidden="true"
              >
                {leadingIcon}
              </span>
            ) : null}
            <span className="shrink-0 text-[var(--color-text-muted)]">{field.label}</span>
            <span className="max-w-[min(8rem,36vw)] truncate font-medium text-[var(--color-text)]">
              {firstLabel}
            </span>
            {remaining > 0 ? (
              <span className="shrink-0 rounded-full bg-[var(--color-surface-hover)] px-1.5 text-[11px] font-medium leading-[18px] tabular-nums text-[var(--color-text-secondary)]">
                +{remaining}
              </span>
            ) : null}
            <ChevronDownIcon
              className="size-3 shrink-0 text-[var(--color-text-faint)]"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] min-w-60 overflow-y-auto p-1.5"
        >
          <FilterOptions
            field={field}
            selected={selected}
            onChange={onChange}
            labels={labels}
            optionTestId={optionTestId}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        data-testid={`${testIdPrefix}-remove-${field.id}`}
        aria-label={labels.removeField(field.label)}
        onClick={() => onChange(field.id, [])}
        className="m-0.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]"
      >
        <XIcon className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function FilterOptions({
  field,
  selected,
  onChange,
  labels,
  optionTestId,
}: {
  field: FilterField;
  selected: string[];
  onChange: (fieldId: string, next: string[]) => void;
  labels: FilterBarLabels;
  optionTestId: (fieldId: string, value: string) => string;
}) {
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLocaleLowerCase();
  const filteredOptions = useMemo(() => {
    if (!keyword) return field.options;
    return field.options.filter(
      (option) =>
        option.label.toLocaleLowerCase().includes(keyword) ||
        option.value.toLocaleLowerCase().includes(keyword),
    );
  }, [field.options, keyword]);
  const searchable = Boolean(labels.optionSearchPlaceholder && labels.noOptions);
  const allSelected = selected.length === 0;

  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-2 px-2 pt-1 pb-1.5">
        {field.icon ? (
          <span
            className="flex size-4 shrink-0 items-center justify-center text-[var(--color-text-muted)] [&_svg]:size-4"
            aria-hidden="true"
          >
            {field.icon}
          </span>
        ) : null}
        <span className="truncate">{field.label}</span>
      </DropdownMenuLabel>
      {searchable ? (
        <div className="relative mb-1 px-0.5">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--color-text-faint)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={labels.optionSearchPlaceholder}
            aria-label={labels.optionSearchPlaceholder}
            className="h-8 rounded-[var(--radius-8)] border-[var(--border-subtle)] bg-[var(--color-surface)] pl-8 text-[12px] shadow-none focus-visible:border-transparent focus-visible:bg-[var(--color-surface)]"
            onKeyDown={(event) => {
              // Keep text-editing keys/typeahead local to the search input;
              // Escape continues to bubble so Radix can close the open layer.
              if (event.key !== "Escape") event.stopPropagation();
            }}
          />
        </div>
      ) : null}
      {field.allLabel ? (
        <DropdownMenuCheckboxItem
          checked={allSelected}
          data-testid={optionTestId(field.id, "all")}
          onSelect={(event) => {
            if (!field.singleSelect) event.preventDefault();
          }}
          onCheckedChange={(nextChecked) => {
            if (nextChecked) onChange(field.id, []);
          }}
          className="min-h-9 gap-2 rounded-[var(--radius-8)] py-1.5 pr-9 pl-2 data-[state=checked]:bg-[var(--color-surface-selected)] [&>span:first-child]:left-auto [&>span:first-child]:right-2.5 [&>span:first-child]:text-[var(--color-primary)]"
        >
          <span className="flex-1 truncate">{field.allLabel}</span>
        </DropdownMenuCheckboxItem>
      ) : null}
      {filteredOptions.length === 0 ? (
        <div className="px-2.5 py-6 text-center text-[12px] text-[var(--color-text-muted)]">
          {labels.noOptions}
        </div>
      ) : (
        filteredOptions.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={checked}
              data-testid={optionTestId(field.id, option.value)}
              onSelect={(event) => {
                if (!field.singleSelect) event.preventDefault();
              }}
              onCheckedChange={(nextChecked) => {
                if (field.singleSelect) {
                  // Single-select legacy filters always retain one value.
                  onChange(field.id, [option.value]);
                  return;
                }
                const next = nextChecked
                  ? [...selected, option.value]
                  : selected.filter((value) => value !== option.value);
                onChange(field.id, next);
              }}
              className="min-h-9 gap-2 rounded-[var(--radius-8)] py-1.5 pr-9 pl-2 data-[state=checked]:bg-[var(--color-surface-selected)] [&>span:first-child]:left-auto [&>span:first-child]:right-2.5 [&>span:first-child]:text-[var(--color-primary)]"
            >
              {option.icon ? (
                <span
                  className="flex size-4 shrink-0 items-center justify-center text-[var(--color-text-muted)] [&_svg]:size-3.5"
                  aria-hidden="true"
                >
                  {option.icon}
                </span>
              ) : null}
              <span className="flex-1 truncate">{option.label}</span>
              {typeof option.count === "number" ? (
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--color-text-faint)]">
                  {option.count}
                </span>
              ) : null}
            </DropdownMenuCheckboxItem>
          );
        })
      )}
    </>
  );
}

export interface SortOption {
  value: string;
  label: string;
}

export function SortMenu({
  value,
  options,
  onChange,
  label,
  testIdPrefix,
}: {
  value: string;
  options: SortOption[];
  onChange: (value: string) => void;
  label: string;
  testIdPrefix: string;
}) {
  const current = options.find((option) => option.value === value);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid={`${testIdPrefix}-sort`}
          aria-label={label}
          className={triggerClass}
        >
          <ArrowUpDownIcon className="size-3.5" aria-hidden="true" />
          <span className="hidden max-w-36 truncate md:inline">{current?.label}</span>
          <ChevronDownIcon className="size-3 opacity-60" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              data-testid={`${testIdPrefix}-sort-${option.value}`}
            >
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
