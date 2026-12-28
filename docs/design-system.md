# Open Doing Design System

The single visual authority for this repo. `apps/web/src/app/tokens.css` holds every
value; this document explains when to use which tier and which component owns which
decision. Enforced by the color guard test (`apps/web/src/design/color-guard.test.ts`).

The HTML prototypes under `docs/archive/prototypes/` were the pre-2026-12-12 baseline.
They are retired: local-only history (not git-tracked), reference only, never the
source of truth. Copy authority is the zh/en message catalogs
(`apps/web/src/i18n/messages/`) and the live UI.

## Token layers

`tokens.css` is organized in three layers — only the semantic layer is consumed by
components:

1. **Primitive** — raw values (`--purple-600`, `--ink-700`, `--space-4`, `--text-h1`,
   `--radius-12`, `--shadow-rest`, `--duration-quick`). Never referenced directly from
   components, with one exception: the shadcn-migration numeric radius aliases
   (`--radius-4/6/8/12/16`) which vendored components and panels use as arbitrary values.
2. **Semantic** — meaning-named slots (`--color-text`, `--status-overdue`,
   `--priority-medium`, `--warning-600`, `--border-subtle`, `--surface-glass`, …).
   Components reference **only** these via `var(--…)`; Tailwind palette classes are
   banned.
3. **Component** — per-component contracts (`--card-padding`, `--input-height`,
   `--content-max-width*`, `--tag-*`). Consumed by the shared composites listed below.

Adding a value: put it in `tokens.css` `:root`, reference it via `var()`. The color
guard fails on any bare hex/rgba literal in `apps/web/src` outside the whitelist
(current survivors: `BrandMark.tsx` logo internals, vendored recharts defaults in
`shadcn/chart.tsx`, decorative micro-shadows in `TagFormDialog.tsx`, one derived-color
assertion in `trend-chart.test.tsx`), and on any `var()` reference that is not defined
in `tokens.css`/`globals.css` (exemptions: `--radix-*`, `--tw-*`, `--spacing`,
fallback-bearing refs, chart-config-generated `--color-<key>` inside chart files).

## Font scale

Nine tiers, snapped sitewide (2026-12-12). Components write sizes as arbitrary values
(`text-[30px]`); Tailwind's built-in `text-sm` (14px) / `text-base` (16px) coincide
with tiers and are legal.

| tier | px | use |
|---|---|---|
| hero | 40 | not-found 404 glyph |
| landing display | 40–60 hero; 30–42 section; 32–48 system | landing display headings only |
| h1 | 30 | page-level H1 via `PageHeader`, stat numbers |
| h2 | 22 | section headings on dashboards |
| h3 | 16 | block headings (settings/MCP/legal sections), dialog titles |
| lg | 15 | emphasized body text |
| base | 14 | body text, button labels |
| sm | 13 | secondary body, meta text, table cells |
| caption | 12 | badges, helper rows |
| tag | 11 | pills, chips, dense micro-labels (calendar cells, gantt) |

Named exceptions (inline H1 allowed, documented): auth login uses 26px and register
24px (both 23px below 480px) in the centered workspace panel; landing hero uses
landing display. The landing display uses
natural `text-wrap: balance`; English keeps tracking `-0.036em` and line-height
1.07, while Chinese uses tracking `-0.012em`, line-height 1.18, semantic line
breaks from the message catalog, 15px intro copy at 1.85 line-height, and the
shared rhythms in `features/landing/typography.ts`. Chinese section headings use
1.18 line-height / `-0.02em` tracking; section intros use 1.82 line-height and
24px top spacing. Shared `landingHeroTitleClass`, `landingSectionTitleClass`,
and `landingFeatureTitleClass` in `features/landing/typography.ts` own the
responsive display sizes; section intros remain 15–16px. The landing hero's
second clause may use `--brand-gradient` clipped to text, matching the approved
prototype; MCP commands use `--font-mono` at 12px with 1.75 line-height. `text-[0px]` in `SpaceNavMenu` is
a collapsed-badge layout hack, not typography.

## Spacing

4px grid: `--space-1..8` = 4/8/12/16/24/32/48/64. Card padding default is **p-4**
(`--card-padding`); `p-5` and `px-4 py-3` are legal named variants where density
calls for it — do not mass-convert either direction. Page vertical rhythm uses
`py-8` / `min-[861px]:py-10` as established by the dashboard pages.

## Radius scale

`--radius-xs 4 / sm 6 / btn 8 / card 12 / panel 16 / pill 9999` (plus numeric aliases
`--radius-4/6/8/12/16`). Tailwind's `rounded-md/lg/xl/2xl` (6/8/12/16) coincide with
the scale and are legal aliases. Buttons and tags are pill
(`--radius-pill`); cards are 12px via `CARD_SHELL`.

## Color slots (semantic index)

- Text: `--color-text`, `--color-text-secondary/muted/faint` (ink ramp)
- Surfaces: `--color-surface`, `--surface-subtle/inset/cool`, `--surface-glass` (topbar blur),
  `--surface-theater` (landing project-system dark stage)
- Borders: `--border-default`, `--border-subtle` (row dividers), `--border-strong`
- Status: `--status-todo/progress/done/overdue/due-soon` (+ `-bg`), `--warning-600/700`
  (due-soon text tiers), `--error-*`, `--success-*`, `--info-500/600`
- Priority: `--priority-medium`, `--priority-low` (high reuses `--status-overdue`)
- Accents (avatars/category dots): `--accent-coral/tangerine/mint/sky/lavender` with
  `-bg` tints and `-text` dark-text tiers (`--accent-lavender-text`,
  `--accent-mint-text`, `--accent-tangerine-text`)
- Calendar: `--calendar-event-blue/pink` (assignee palette pairs with the accent tokens)
- Brand: `--color-primary` (+ `-hover`, `-bg`), `--brand-gradient` (the only CTA
  gradient source), `--purple-300` (dark-stage accent text), `--overlay-bg` (dialog scrim)
- Auth workspace: `--auth-page-background`, `--auth-card-background/border/shadow`,
  `--auth-context-background/border`, and `--auth-orbit(-accent)` own the shallow
  violet/cyan glow, glass panel and orbit decoration; do not replace them with
  component-local hex/rgba values
- Moments: `--moment-up/down/periodic-color`

## Component rules

**Auth workspace** — `/login` and `/register` share the lightweight `AuthShell`:
a 400px login panel and 680px registration panel (both fluid below those widths),
16px panel radius, and 40px desktop / 44px mobile inputs and primary buttons.
Registration stays one page: two columns with shared `grid-template-rows: subgrid`
tracks align the section heading and four field rows; field errors live inside their
grid item so later rows move together. Below 768px the columns become one in DOM
order: account → profile → invitation → consent/submit. Decorative orbit/context
cards are hidden from assistive technology; entry and panel-size motion is short,
one-shot and disabled by reduced-motion preferences.

**Button** — every clickable button goes through `Button` (client) or
`buttonVariants()` (importable from `shadcn/button-variants.ts`, no `"use client"`,
for RSC `<Link className={…}>`). All shapes are pill. **Primary actions are solid
purple (`default` variant)**; the `gradient` variant is confined to brand-entry
surfaces only (login/register, landing, 404) — enforced by
`apps/web/src/design/brand-gradient-guard.test.ts` (new brand-entry files must be
registered in its `BRAND_ENTRY` list). Never hand-write `bg-gradient-to-r` or inline
brand-gradient styles. Decorative (non-clickable) gradient surfaces may use
`var(--brand-gradient)` directly. `variant="quiet"` is an opt-in lightweight action
for open detail canvases: transparent by default with hover/focus surface feedback;
it does not replace primary actions in forms, dialogs, or the main task workflow.

**Overlays (menus / popovers / dialogs)** — shadows come only from tokens: menus,
popovers, tooltips and select panels use `shadow-[var(--shadow-popover)]`; dialogs,
alert dialogs and sheets use `shadow-[var(--shadow-modal)]` (Tailwind built-in
`shadow-md/lg/xl` are banned in overlay files — enforced by
`apps/web/src/design/overlay-shadow-guard.test.ts`). Radius tiers: floating panels
(menus, select panels, popovers) 12px (white surface, 1px `--border-subtle`; menus
and select panels `p-1.5`, popovers keep their own padding), tooltips 8px,
dialogs/sheets 12px. DropdownMenu/Select/Popover content suppress the browser focus
outline with `outline-hidden` (enforced by
`apps/web/src/design/menu-surface-guard.test.ts`);
menu rows are 13px, `--radius-8`, `min-h-[34px]`, labels 12px muted, separators
`--border-subtle` inset. Hover is two-tier: **menu items** (DropdownMenu/Select
semantics use `focus:bg-accent`; list rows inside popovers — docs filter, account
card, share panel — use `hover:bg-accent`) changing only the background (the violet
surface-cool tint) — text stays `--ink-900`; selected items use `--primary-bg` +
`--primary` text (DropdownMenu via `data-selected`, SpaceSwitcher renders a check;
popover rows via `aria-pressed` / `aria-checked`); **rows**
(notification lists, table rows) use `var(--color-surface-hover)`. Menu-like pill pickers go through
`AttrPillMenu` (vendored DropdownMenu base — keyboard navigation for free, multi-select
via `DropdownMenuCheckboxItem` with `onSelect` preventDefault); pills hosting a Calendar
stay on the `AttrPill` Popover shell (kept-bubble class). Self-drawn panels must never
re-introduce a third hover color or hand-written overlay shadows.

**Dialogs** — `DialogShell` (`components/ui/DialogShell.tsx`) is the only dialog shell;
business code must not mount `DialogContent` / `AlertDialogContent` directly. It
carries `--radius-12` + `shadow-[var(--shadow-modal)]` + `p-6 gap-4` and four width
tiers mapped by **purpose** (width follows purpose): `confirm` 440px (confirmation /
short prompt dialogs, including `ConfirmModal`, whose `AlertDialogContent` mirrors the
440 width), `form` 520px (simple forms / settings / link pickers), `structured`
900px (structured project / task forms, with the fixed `min(90dvh,880px)` shell), and
`structuredCompact` 680px (compact structured forms, auto height — the default task
form size, expanded to `structured` via a `headerActions` toggle beside the close
button). The 900px shell class string lives only inside `DialogShell`; callers pass
`size` plus `title` / `footer` / `onSubmit` / `headerActions`. Passing `animatedSize`
enables the Motion layout transition (`OD_MS.modalResize` 220ms, `OD_EASE.standard`,
gated by `MotionConfig reducedMotion="user"`) so size changes such as the task form
expand/collapse animate instead of snapping. Footer spacing is owned by `DialogFooter` (and
`DialogShell`'s footer) — callers must not add `mt-*` to it. In submit-style form
dialogs (`TaskFormDialog`, `ProjectForm`), footer order is secondary left → primary
right: cancel (`variant="outline"`) first, submit (`default`) last; while submitting,
the primary submit button is disabled and shows `Loader2Icon` spinning.
Long forms that would overflow the dialog height cap may use a vendored Sheet drawer
on the right instead (full height, 520px, pinned header and footer, scrolling body with
hidden scrollbar); `GenerateTokenDialog` is the only one today, and `DialogShell`
remains the only shell for centered dialogs.
Confirm/action dialogs (e.g. `ConfirmModal`, the `DocsIndex` pin picker,
`KeyRevealDialog`) keep their own footer layouts and may simply disable their confirm
button without a spinner. Task-modal inline title inputs at h2 (22px) are a named
exception (Linear-style inline titles, the in-dialog counterpart of the page-H1
tier); compact task forms may use `flex-col gap-3` as a documented variant.

**Forms** — Field labels depend on the tier: 900px structured forms use
placeholder-as-label for the 22px inline title and description, while attribute
labels are carried by the pill row (`AttrPill` / `AttrPillMenu` / `DatePill`); 520px
compact forms use `Label` above the control (`gap-2`). In structured task/project
forms (`TaskFormDialog`, `ProjectForm`), form-level errors render as
`<Alert variant="destructive" role="alert">`; 520px narrow forms keep their local
error element (e.g. `TagFormDialog`'s `<p role="alert">`). Field errors are 13px
`--error` copy tight below the field; in `TaskFormDialog`, pill-row field errors
stack as a 13px `--error` list below the pill row. `TaskFormDialog` (create and edit)
hides the DialogTitle visually (`sr-only`, keeps the accessible name) so the 24px
light-gray inline title placeholder is the modal hero; description uses 15px
`--ink-400` placeholder. It orders fields title → description → attribute pill row →
attachments → footer, with no divider between description and pills; the description
textarea is compact (`min-h-[72px]`) in the default `structuredCompact` size and grows
(`min-h-[120px] flex-1`) in the expanded `structured` size. Task and project description
fields (`TaskFormDialog`, `ProjectForm`) carry `CharCounter` (right-aligned
`value / max` below the textarea); in the compact task form the counter appears once
the description has content or the form is expanded; existing title counters stay
unchanged.

**Date components** — one family only, exported from
`components/ui/date-picker.tsx`: `DatePicker` (native input + Popover calendar, for
520px label-above forms), `DatePill` (compact pill date field, for structured
attribute rows such as task forms), and `LocalizedCalendar` (the only direct calendar
wrapper, for `AttrPill`-hosted date pickers and calendar views). Locale follows
next-intl `useLocale()` (`en` → `enUS`, otherwise `zhCN`), the week always starts on
Monday, and prev/next-month aria labels come from `date.*` message keys. Business
code must not render bare `<Calendar>` or native `type="date"` inputs — enforced by
`date-guard`.

**Segmented control** — one spec only: `components/ui/SegmentedControl.tsx`
(pill track `bg-(--ink-900)/[0.04] p-[3px]`, sliding white active pill via Motion
`layoutId`, default h-7/13px and sm h-6/12px). `semantics="tab"` gives roving-tabindex
arrow-key navigation; `semantics="group"` gives `aria-pressed` buttons. Every
view/range/cycle switcher uses it — no third segmented style. The vendored `tabs.tsx`
has no consumers left and stays as vendored library code.

**Inputs** — default height is `--input-height` (36px) via `h-[var(--input-height)]`;
`select`'s `data-[size=sm]:h-8` is the named **compact input tier (32px)** for filter
bars. Focus ring is uniform family-wide:
`focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[3px]`, with
`aria-invalid` using the `--error` ring. Opt-in detail-canvas variants are not global
defaults: `Input variant="bare"` is borderless/transparent for lightweight composers,
`Textarea variant="subtle"` rests on `--surface-subtle` and gains a white focus surface,
and `SelectTrigger variant="ghost"` is text-like until hover/focus. These variants keep
the same disabled, error, keyboard, and focus-visible contracts; structured forms and
overlay forms continue to use the default bordered control.

**Tables** — new business lists use `components/ui/DataTable.tsx` (TanStack Table)
rather than copying page-specific `<table>` markup. Columns own their layout through
`meta: { width, align, headerClassName, cellClassName }`; `width` is emitted into
`colgroup`, and `align: "right"` applies to both header and cells. Use `minWidth` for
horizontal overflow, `empty.mode: "row"` for filtered empty results, and the shared
pager labels for all pagination. One header spec applies everywhere: 12px, semibold,
natural letter-spacing (do not uppercase or add tracking to localized Chinese labels),
`--ink-400`, `pt-3 pb-3`; row separators on `--border-subtle` (headers keep
`--border-default`), selected rows use `bg-[var(--purple-08)]` with
`hover:bg-[var(--purple-14)]`, row hover `hover:bg-[var(--color-surface-hover)]`,
cell padding `px-3 py-3 align-middle`.
The component's card wrapper uses `CARD_SHELL`; the codes-table progress bar consumes
`--progress-height/--progress-radius`. Existing specialized lists migrate to this
shell incrementally instead of creating another table implementation.
`SpaceTaskTable` is the specialized task-domain consumer: it keeps optimistic
status editing, origin-aware links and task filtering in the feature layer,
while DataTable owns pagination, column geometry, selection and batch UI.
`TagsModuleView` uses the same shell for tag type/search filtering and batch
deletion without introducing a second table implementation.
Embedded tabs and canvas-first list pages may use `surface="bare"`; the project
list is the first full-page consumer. Bare tables keep the same header and row
separators, hover/selection states, pagination, batch bar, and horizontal scroll
contracts; only the outer card border, radius, background, and shadow are removed.
`scrollClassName` and `meta.headerClassName` preserve container-query
sticky-header gates. Bare full-page rows may use `rowClassName` to add a row
interaction group: trailing row actions can rest at opacity 0 only on
hover-capable precise pointers, and must reappear on row hover, keyboard
focus-within, trigger focus-visible, and open-menu state; coarse pointers keep
the actions visible.

Project detail's Tasks tab is a data work surface, not a reading column: when the
project Inspector is hidden it uses the full `PageContainer` content width instead
of the overview/activity `max-width: 976px; margin-inline: auto` reading measure.
The tab row owns the Inspector toggle on its trailing edge; the task filter bar uses
`align="right"` and shares the table's left/right content edges. The project Inspector
sits beside the data surface from `xl` upward and stacks below it on smaller tablets.
Project-context `SpaceTaskTable` uses denser fixed columns (team `min-width: 980px`,
personal `880px`) and its container-query overflow/sticky gate matches that minimum
width, so the table either fits the data surface or scrolls inside its own region
without pushing the page canvas horizontally. Overview and activity tabs retain the
centered reading measure.

Task view toolbars separate space scope from view switching: URL-driven scope
such as team assignee uses a smaller segmented control on the first row, while
the board/list/gantt tabs own the next leading row. List-local filters, project
filters, search, and sort remain in the trailing cluster of the view-tab row.
On narrow viewports rows and clusters may wrap, but controls retain their test
ids, URL contracts, keyboard semantics, and no-page-horizontal-overflow behavior.

**List filtering** — use `components/ui/FilterBar.tsx` for Linear-style list
filters instead of a row of always-visible selects. The quiet Filter entry
opens a familiar field menu with semantic field icons and selected-value
counts; each field opens a nested value menu with option icons, selected state,
and optional facet counts. The option search appears only for long option lists
so short status/priority menus stay directly scannable. Set `align="right"` for
a trailing list toolbar: the filter/applied-chip cluster packs toward the
search and sort controls, and menus use end alignment without introducing a
separate two-pane filter surface. Multiple values in one field are ORed,
separate fields are ANDed, and selections stay open for multi-select. Legacy single-value filters may set `singleSelect` plus an `allLabel`; the shared panel preserves “All / one value” semantics with the same entry, tokens, keyboard behavior, and floating surfaces.
Applied fields become query tokens: a neutral `--color-surface` chip with a
`--border-subtle` edge, muted field name, strong content label, optional
`+N` overflow, a chevron that reopens the value panel, and a separate remove
control. Do not use large purple-filled chips for ordinary applied filters;
brand purple remains for focus, selected indicators, and small count accents.
An optional Clear filters action follows the tokens. Search and `SortMenu`
belong to the same trailing view-control cluster. Filter and sort triggers use
the quiet L2 treatment: transparent by default, `--color-surface-hover` on
hover/open, and `--color-surface-selected` for the active Filter trigger; the
resting search field uses a `--border-subtle` boundary and gains a white focus
surface. Floating field/value menus keep their L5 surface, border, and
`--shadow-popover`. View state belongs in URL params where the list supports
refresh/share; use `lib/list-view-url.ts` for scalar/repeated/comma-separated
parsing. DataTable selection is scoped to the current page and clears on
paging or `selectionResetKey` changes; batch actions use the shared bottom
action bar.

**Badges** — the vendored badge base IS the spec: pill (`--tag-radius`), tag font
size (`--tag-font-size`), `px-2.5 py-0.5`; variants only override colors. Do not
override radius/padding per call site. `TagPill`'s 13px md tier is a named exception
(it is a physical tag, not a status badge).

**Attribute pills** — the Linear-style form attribute rows use a **compact pill tier
(~30px, `attrPillTriggerClass`)**, deliberately smaller than the 36px input tier;
`DatePill`/`TaskTagPicker`/`AttrPillMenu` share that one shell constant with 16px line
icons (`size-4`) beside 13px labels. Invalid state adds
`border-[var(--error)] ring-[3px] ring-[var(--error)]/25`, matching the form
`aria-invalid` spec. In `TaskFormDialog` the primary pill row orders high-frequency
attributes as Priority → Assignee (team) → Project → Labels; low-frequency attributes
(Milestone, Start date, Due date) are omitted by default and revealed inline from a
circular `…` (`MoreHorizontal`) overflow button at the row's end, whose menu lists
"设置里程碑 / 设置开始时间 / 设置截止日期" for any still-hidden attribute. Prefilled
values (edit mode or `defaultDueDate`) render their pill immediately; revealed pills
stay in the row for the open dialog.

**PageHeader** — the only page-level H1 on dashboard/space/admin pages (30px H1 +
13px subtitle + right-aligned actions). Pages whose header embeds non-text content
(avatar rows, inline-edit titles, detail grids) keep a custom layout but must copy
PageHeader's exact title classes, with a `// WHY:` comment pointing at PageHeader.

**CARD_SHELL** (`components/ui/card.ts`) — the elevated card shell (12px radius +
`--border-default` + white + `--shadow-rest`). `SOFT_PANEL_SHELL` is its light-frame
sibling for dashboard/workspace panels: same radius, border, and white surface, but no
resting shadow. Padding stays caller-supplied (p-4 default per spacing rules). Never
re-inline either shell class string.

**PageContainer** (`components/ui/PageContainer.tsx`) — page max-width + centering:
`default` 1320 / `taskDetail` 1160 / `admin` 1080 / `medium` 820 / `form` 680 /
`narrow` 600 / `xs` 520, values in `--content-max-width*`. Every dashboard page's outer
container uses it; landing keeps its own 1120px width (out of scope, not a token tier).

**Dashboard / workspace overview pilot** — personal and team Dashboard routes use
`PageContainer width="admin"`. Visual review moved the pilot from fully open sections to
**soft frames**: the shell canvas is already a white surface, so transparent sections did
not group dashboard panels strongly enough. Primary dashboard regions use `Panel`
(`SOFT_PANEL_SHELL` in `components/ui/card.ts`): 12px radius, white surface, 1px
`--border-default`, caller-supplied padding, and no resting shadow. This is a lighter
sibling of `CARD_SHELL`, which keeps `--border-default` plus `--shadow-rest` for surfaces
that need stronger elevation. The four top metrics use one segmented `StatStrip` panel
(`components/ui/StatStrip.tsx`): a single `SOFT_PANEL_SHELL` containing 4 (Dashboard /
Analysis) or 5 (Tasks) responsive cells separated by `--border-subtle` lines (2 columns
below `861px`; Tasks adds a 3-column step at `481px`). Each `StatStripCell` uses 13px
secondary labels, 30px values, 12px hints, and an optional 16px line icon in a semantic
token tone without a colored background. The default `StatCard` variant remains `card`
for compatibility; the Admin overview and other workspace panels use `soft`; `quiet`
remains available for genuinely borderless prose/property surfaces. Dashboard primary
regions use
`SectionHeading size="dashboard"` (22px bold H2 + optional right-aligned hint/action), with
32px above primary regions and 48px between the paired desktop overview columns. Lists
inside a `Panel` stay open at row level: rows use spacing, restrained hover/focus feedback,
and no mandatory top divider; the panel border supplies the region boundary. Expanded
member-load detail and semantic moment pills may retain L3 subtle/tinted surfaces. On
screens below `861px`, task-row due dates move into the wrapping metadata row instead of
occupying a permanent nowrap trailing column, so long task titles retain the available
content width. Carousel pages that are not current must be inert/hidden from assistive
technology and keyboard tab order; pager controls remain ordinary accessible buttons.

**Analysis workspace pilot** — personal and team Analysis routes reuse the same soft-frame
language for the four top metrics (one segmented `StatStrip`) and every chart,
project-overview, member-load, tag, and stale-task region. Outer regions use
`SOFT_PANEL_SHELL` with 32px vertical rhythm;
internal row separators and the pace-column divider use `--border-subtle` rather than
`--border-default`. Project overview tiles are nested frames: 12px radius, white surface,
1px `--border-subtle`, and no resting/hover shadow or lift; the empty/no-project tile uses
a dashed `--border-default` boundary on `--surface-subtle`. Chart tooltips and other
floating data tips retain their own elevated overlay treatment.

**Tasks stat strip** — the Tasks `KanbanStatStrip` reuses the same segmented `StatStrip`
shell (5 cells, 2/3/5 responsive columns) while each cell remains a filter button:
`aria-pressed` marks the active filter, hover/selected surfaces use the existing
`--color-surface-hover` / `--color-surface-selected` tokens, and URL filter/view behavior
is unchanged. Its `HintBadge` stays above the strip.

**Settings, tags, and team administration** — ordinary settings groups, the tags
table shell, and team-management sections use the same `SOFT_PANEL_SHELL` language.
Page-level groups use 24px vertical rhythm; avatar/UID/reminder/member/danger-zone row
separators and table rows use `--border-subtle`. Forms, confirmation dialogs, dropdowns,
and tag edit dialogs retain their existing input/focus/overlay boundaries; the soft
panel is only the page-level grouping surface.

**Account, invitation, About, MCP, and Admin surfaces** — account `/settings`,
`/invites`, `/about`, and `/mcp-integration` use the same soft-panel language for
ordinary information groups. MCP token/config/capability sections keep their dark code
surface, nested configuration border, dialogs, and copy/reveal controls. The standalone
`/admin` console uses `SOFT_PANEL_SHELL` and `StatCard variant="soft"` for overview,
table, filter, code, and detail regions while retaining its own AdminSidebar layout; it
does not mount the dashboard Topbar slot. Internal footer/summary separators use
`--border-subtle`.

**Calendar, Moments, and Documents workspace pilot** — Calendar's month grid,
week agenda, and upcoming list use `SOFT_PANEL_SHELL` (12px radius, 1px
`--border-default`, no resting shadow); the calendar grid keeps `overflow-hidden`
and its narrow-viewport horizontal scroll, while internal expand/collapse separators
use `--border-subtle`. Moment cards use the same soft frame and a border-color-only
hover response; the card wall keeps its responsive auto-fill grid with 32px top rhythm.
The Documents index groups its tabs/search/filter/settings toolbar and `DataTable` in
one `Panel` with `p-0` and `overflow-hidden`; the toolbar is separated from rows by
`--border-subtle`, and the table uses `surface="bare"` so it does not nest a second
card. Pinned document tiles use `SOFT_PANEL_SHELL` without lift or hover shadow.
Document editor paper, project-detail attachment `DocumentsCard`, dialogs, popovers,
calendars, and drag/overlay surfaces retain their established stronger boundaries.
The document editor header (breadcrumb, save status, more menu, Share) portals into the
AppShell Topbar context slot like the task detail breadcrumb, so its breadcrumb aligns
with the Tasks module and the Documents index; when the slot is absent it falls back to
an in-flow header.

**Task detail / frameless workspace pilot** — the personal and team task detail routes
use `PageContainer width="taskDetail"` and a content-first grid:
`minmax(0, 1fr) var(--task-detail-aside-width)` (272px aside) with
`gap-x: var(--task-detail-grid-gap)` (`clamp(32px, 4vw, 64px)`), collapsing to one
column below the `1180px` layout breakpoint. The title is the page's first H1; ordinary
sections use `SectionHeading` (16px) plus spacing rather than cards, borders, or
shadows. Right-side properties use `PropertyList` / `PropertyRow`: the label column is
`--task-detail-label-width` (88px), each row has
`min-height: var(--task-detail-property-row-height)` (36px), and interactive values use
transparent L2 surfaces with hover/focus feedback. Read-only permissions must render
plain values without an edit affordance.

The task detail title and description use the local `InlineEditable` primitive. Its
view state is a text-like button with an explicit accessible name. The description uses
the full content width, while the title uses `variant="title"`: matching negative
horizontal margins and padding make the hover/focus chrome hug the title text in both
view and edit states without shifting the glyph baseline. Editing must stay in place:
the editor reuses the same font size, weight, line height, tracking, color, width, and
zero text padding as the view state, and renders an auto-growing `Textarea
variant="bare"` with no minimum field height, border, background, or shadow. In engines
that support `field-sizing: content`, the title editor also hugs its one-line content
width and wraps only after reaching the available column width; unsupported engines keep
the stable full-width fallback. The only field-like feedback is a restrained 2px token
focus ring with a matching offset;
the pending spinner sits beside the text rather than overlaying long content. The
single-line title commits on Enter (including Shift+Enter, so no newline is inserted) or
blur; the multi-line description preserves line breaks and commits on Cmd/Ctrl+Enter or
blur. Escape cancels and restores the last server value. Key handling must ignore IME
composition Enter events. Saves go through the existing `onAction.updateTask` / Server
Action path with optimistic local values and rollback; there is no debounce autosave. If
a save fails, the editor stays open, shows a `role="alert"` error, and returns focus to
the field. The retained full edit dialog remains available from the header.

The header keeps the durable task actions visible: the full edit dialog, complete/reopen,
and the more menu. Destructive deletion stays in the more menu but retains its
confirmation modal. The title-meta `StatusTag` is a non-interactive scanning readout;
the Inspector status value itself is the single full-status menu trigger, using the same
status visual with a quiet hover/focus surface and chevron. The header complete/reopen
action remains a high-frequency binary shortcut, not a second full status menu. Property
rows, subtask composer, and comment composer remain transparent or subtle L2/L3 surfaces;
floating menus, date calendars, dialogs, and delete confirmation keep L5/L6 boundaries.

All primary `(dashboard)` workspace routes use the Topbar breadcrumb pattern rather than
an in-flow breadcrumb above the page header: personal and team Dashboard, Projects,
Tasks, Calendar, Analysis, Tags, Settings/Team Administration, Moments, Documents,
Account Settings, Invites, About, and MCP Integration. The client `TopbarBreadcrumb`
component owns the portal into the Topbar's stable `data-app-topbar-context` mount point
and falls back to normal document flow when that slot is absent; `AppShell` props and the
frozen dashboard layout imports remain unchanged. Task detail keeps the same portal
behavior inside `TaskDetailView`. RSC pages assemble localized items from existing
`nav`/page copy. Task-module origin renders `Space / Tasks / Task`, while
project/default origin renders `Space / Projects / Project / Task`; project detail
renders `Space / Projects / Project`. The contextual `Tasks` or `Project` crumb reuses the
existing `backHref`, so list page, filters, and the project `tab=tasks` state survive
the round trip. The shared space navigation uses the same origin contract: a nested team
task-detail route with `from=tasks` highlights the Tasks module, while `from=project`
and default project-scoped entries keep Projects highlighted. Every segment can shrink
and truncate for long project/task names; links keep a 32px minimum hit area and visible
focus ring. The final item is truncated and carries `aria-current="page"`. The standalone
`/admin` console keeps its separate sidebar layout and does not use the AppShell Topbar.

The title meta row carries status, due date, overdue/due-soon markers, and tag editing
in the main content column. The right rail is an Inspector-style property list: a
`Properties` heading, 14px decorative Lucide icons beside labels, aligned label/value
columns, and no card border, shadow, or row dividers. Property values share the `dd`
zero-x text baseline: plain text and links start at that edge; padded controls use
`PROPERTY_VALUE_CONTROL_CLASS` (`-ml-2` plus `px-2`, preserving the hover/focus hit area
while returning their text to the baseline); read-only status badges use
`PROPERTY_VALUE_BADGE_CLASS` (`-ml-2.5`, matching Badge's `px-2.5`), while the editable
status menu uses `PROPERTY_VALUE_CONTROL_CLASS` around its status badge and chevron. A stacked control
wrapper (for example assignee plus email) takes the full `dd` width with `w-full min-w-0`,
which prevents a `w-fit` Select trigger and its column wrapper from shrink-to-fit cycling
and clipping a short placeholder such as “Unassigned”. Start/due dates use
the existing `DatePicker` through a transparent trigger surface; an empty date first
renders a quiet `Set date` action and only mounts the date input after activation,
avoiding the native empty-date placeholder. Date picker popovers, dropdown menus,
confirmation dialogs, and the full task edit dialog keep their L5/L6 boundaries.

The surface hierarchy remains explicit: L0 page canvas and L1 sections are transparent;
L2 controls are transparent until hover/focus; L3 composers/editing wells use
`--surface-subtle`; L4 bordered cards remain available where a boundary is useful (for
example project detail's default `DocumentsCard variant="card"`); L5 popovers/dropdowns
and L6 dialogs/modals keep their borders and shadows. Task detail routes no longer mount
a documents attachment region; project detail keeps the default `DocumentsCard` placement
and its linking, private-document upgrade, and unlink flows. The documents domain model,
existing task-document links, Server Actions, and MCP read tools remain intact for
compatibility; removing the task module UI entry does not delete historical associations.
Subtask and comment composers use progressive disclosure rather than permanently framed
forms. The subtask composer is a one-row ghost field: the quiet Add action appears only
after non-empty draft text exists, Enter submits, and Escape clears/blurs. The comment
composer starts as a one-line ghost field; focus or draft text expands the L3 subtle well,
character counter, Cancel, and Post actions. Escape clears and collapses an empty/cancelled
draft. Row-level destructive actions remain keyboard reachable, become visible on focus
and coarse pointers, and task deletion still opens the existing `ConfirmModal`. These
interactions use the existing callbacks and explicit submit/blur semantics; they do not
introduce debounced autosave, alter Server Actions/permissions/progress logic, or roll out
to other modules.

Task attachments belong to the same open content canvas, not to a restored ordinary
Card. The detail route always renders the attachment region when attachment data is
available, including an empty existing task: the empty state is a compact L3 dashed
upload well rather than a bordered content Card, while a populated section exposes the
same upload action as a quiet heading icon button. Detail-canvas file selection uploads
immediately through the dedicated attachment API and refreshes the RSC attachment list
after success; it does not open the task edit dialog, save task fields, or introduce task
autosave. File rows use a transparent L2 surface and reveal
`--color-surface-subtle` on hover, with 14px medium file names, 12px metadata,
truncation, and persistent download/delete hit areas. The create/edit dialog also owns
an uploading workflow for new tasks and staged edits: its attach trigger is a compact
icon-only circular paperclip button (32px, aligned with the 30px pill row, 1px `--border-default` border on
`--surface-white`, `--color-surface-subtle` hover, `--primary` focus ring, accessible
name from `taskAttachments.add`), matching the prototype; drag-and-drop remains supported
on the trigger wrapper, and selected/uploaded files render in the list below. Upload progress
uses a semantic `role="progressbar"`; failed drafts expose an inline error plus retry and
remove actions; existing files marked for deletion in the dialog show reduced emphasis,
strikethrough, and an undo action until the task form is saved. Detail-level deletion
uses the existing danger `ConfirmModal`; a failed action keeps that modal open and leaves
the server state unchanged. Attachment upload/download uses the dedicated task-attachment
Route Handlers, and deletion uses a dedicated Server Action; this additive boundary does
not change the existing task create/update actions, progress calculation, or permission
model. No new visual token is required: the region reuses the semantic surface, text,
border, primary, error, radius, and focus-ring tokens above.

**Color guard** — `pnpm vitest run apps/web/src/design/color-guard.test.ts`. To add a
whitelisted literal, extend `WHITELIST` with a `why`; to retire one, delete the entry.
Adding a third-party runtime-injected variable namespace → extend the exemptions in
the var-existence test with a justification.

**Dead-token guard** — `apps/web/src/design/dead-token-guard.test.ts` parses the
"3. COMPONENT" section of tokens.css automatically: every component-tier token must
have a `var()` consumer in `apps/web/src`, or be deleted, or be whitelisted with a
reason (currently only `--card-padding`, a documentation anchor). New component-tier
tokens are picked up without touching the guard. Font/spacing tiers are exempt by
design (consumed via numeric equivalence, not `var()`).

**Overlay shadow guard** — `apps/web/src/design/overlay-shadow-guard.test.ts` bans
Tailwind built-in `shadow-md/lg/xl/2xl` in the overlay family (vendored popovers/
dropdowns/selects/tooltips/dialogs/alert-dialogs/sheets + the kept self-drawn panels)
and pins each vendored file to `--shadow-popover` / `--shadow-modal`.

**Date guard** — `apps/web/src/design/date-guard.test.ts` forbids bare `<Calendar>`
and native `type="date"` in business `.tsx` files; the only exemptions are
`components/ui/date-picker.tsx`, `components/ui/shadcn/calendar.tsx` and tests.

**Dialog guard** — `apps/web/src/design/dialog-guard.test.ts` forbids direct
`DialogContent` / `AlertDialogContent` usage in business `.tsx` files (exempt:
`DialogShell.tsx`, `ConfirmModal.tsx`, the vendored `dialog.tsx` /
`alert-dialog.tsx`, and tests) and forbids caller `mt-*` classes on `DialogFooter`.
