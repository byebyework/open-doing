"use client";

import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  ListFilterIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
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
}

export interface FilterField {
  id: string;
  label: string;
  options: FilterOption[];
}

export type FilterValues = Record<string, string[]>;

export interface FilterBarLabels {
  filter: string;
  clearAll: string;
  removeField: (label: string) => string;
}

const triggerClass =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--radius-btn)] border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text)]";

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
  search,
  sort,
  className,
}: {
  fields: FilterField[];
  values: FilterValues;
  onChange: (fieldId: string, next: string[]) => void;
  labels: FilterBarLabels;
  testIdPrefix: string;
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

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid={`${testIdPrefix}-filter`}
              aria-label={labels.filter}
              className={cn(
                triggerClass,
                activeCount > 0
                  ? "bg-[var(--color-primary-bg)] text-[var(--color-primary)] hover:bg-[var(--color-primary-bg-hover)] hover:text-[var(--color-primary)] data-[state=open]:bg-[var(--color-primary-bg-hover)] data-[state=open]:text-[var(--color-primary)]"
                  : "",
              )}
            >
              <ListFilterIcon className="size-3.5" aria-hidden="true" />
              <span>{labels.filter}</span>
              {activeCount > 0 ? (
                <span className="min-w-4 rounded-full bg-[var(--color-primary)] px-1 text-center text-[10px] font-semibold leading-4 text-[var(--color-text-on-primary)]">
                  {activeCount}
                </span>
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            {fields.map((field) => {
              const selected = values[field.id] ?? [];
              return (
                <DropdownMenuSub key={field.id}>
                  <DropdownMenuSubTrigger
                    data-testid={`${testIdPrefix}-field-${field.id}`}
                  >
                    <span className="flex-1">{field.label}</span>
                    {selected.length > 0 ? (
                      <span className="pr-1 text-[12px] tabular-nums text-[var(--color-text-muted)]">
                        {selected.length}
                      </span>
                    ) : null}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-80 min-w-52 overflow-y-auto p-1.5">
                    <FilterOptions
                      field={field}
                      selected={selected}
                      onChange={onChange}
                      testIdPrefix={testIdPrefix}
                    />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              );
            })}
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
          />
        ))}

        {activeCount > 0 ? (
          <button
            type="button"
            data-testid={`${testIdPrefix}-clear`}
            onClick={() => {
              for (const field of activeFields) onChange(field.id, []);
            }}
            className="h-8 cursor-pointer rounded-[var(--radius-btn)] px-2 text-[12px] font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)]"
          >
            {labels.clearAll}
          </button>
        ) : null}
      </div>

      {search || sort ? (
        <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
          {search ? (
            <label className="relative block">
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
                className="h-8 w-full rounded-[var(--radius-btn)] border-[var(--border-subtle)] bg-transparent pl-8 text-[13px] shadow-none hover:border-[var(--border-default)] hover:bg-[var(--color-surface-hover)] focus-visible:border-transparent focus-visible:bg-[var(--color-surface)] sm:w-52"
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
}: {
  field: FilterField;
  selected: string[];
  onChange: (fieldId: string, next: string[]) => void;
  labels: FilterBarLabels;
  testIdPrefix: string;
}) {
  const selectedOptions = field.options.filter((option) => selected.includes(option.value));
  const firstLabel = selectedOptions[0]?.label ?? selected[0];
  const remaining = selected.length - 1;

  return (
    <div
      data-testid={`${testIdPrefix}-chip-${field.id}`}
      className="inline-flex h-8 max-w-64 items-center rounded-[var(--radius-btn)] border border-transparent bg-[var(--color-primary-bg)] text-[12px] text-[var(--color-primary)]"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid={`${testIdPrefix}-chip-trigger-${field.id}`}
            className="flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-l-[var(--radius-btn)] px-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]"
          >
            <span className="shrink-0 text-[var(--color-primary)]/70">{field.label}</span>
            <span className="max-w-32 truncate font-medium text-[var(--color-primary)]">
              {firstLabel}
            </span>
            {remaining > 0 ? (
              <span className="shrink-0 font-medium text-[var(--color-primary)]/70">
                +{remaining}
              </span>
            ) : null}
            <ChevronDownIcon
              className="size-3 shrink-0 text-[var(--color-primary)]/60"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 min-w-52 overflow-y-auto p-1.5">
          <FilterOptions
            field={field}
            selected={selected}
            onChange={onChange}
            testIdPrefix={testIdPrefix}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="h-3.5 w-px bg-[var(--color-primary)]/20" aria-hidden="true" />
      <button
        type="button"
        data-testid={`${testIdPrefix}-remove-${field.id}`}
        aria-label={labels.removeField(field.label)}
        onClick={() => onChange(field.id, [])}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-r-[var(--radius-btn)] text-[var(--color-primary)]/70 transition-colors hover:bg-[var(--color-primary-bg-hover)] hover:text-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]"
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
  testIdPrefix,
}: {
  field: FilterField;
  selected: string[];
  onChange: (fieldId: string, next: string[]) => void;
  testIdPrefix: string;
}) {
  return (
    <>
      <DropdownMenuLabel>{field.label}</DropdownMenuLabel>
      {field.options.map((option) => {
        const checked = selected.includes(option.value);
        return (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={checked}
            data-testid={`${testIdPrefix}-option-${field.id}-${option.value}`}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(nextChecked) => {
              const next = nextChecked
                ? [...selected, option.value]
                : selected.filter((value) => value !== option.value);
              onChange(field.id, next);
            }}
          >
            <span className="flex-1 truncate">{option.label}</span>
          </DropdownMenuCheckboxItem>
        );
      })}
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
